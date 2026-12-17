package com.himmer.tv.core

import java.io.IOException

sealed class PrintOutcome {
    data object Printed : PrintOutcome()
    data class Failed(val reason: String) : PrintOutcome()
}

/** Waits for the printer to finish a job we sent, and decides "printed" or "failed" (which triggers a refund). */
object JobWatcher {
    fun describe(reasons: List<String>): String {
        val clean = reasons.map { it.removeSuffix("-error").removeSuffix("-warning").removeSuffix("-report") }
        return when {
            clean.any { it == "media-jam" || it == "jam" } -> "Paper jam"
            clean.any { it == "media-empty" || it == "media-needed" } -> "Out of paper"
            clean.any { it.startsWith("toner") || it.startsWith("marker-supply") } -> "Toner or ink problem"
            clean.any { it == "door-open" || it == "cover-open" } -> "Printer cover is open"
            else -> reasons.filter { it != "none" }.joinToString(", ")
        }
    }

    /**
     * Polls the printer until the job completes, fails, or takes too long.
     *
     * "Job not found" counts as printed: many printers forget a job as soon as it finishes. The trade-off is
     * that a printer which silently drops a job would also look "printed"; that is why a job that the printer
     * never starts is cancelled after [pendingTimeoutMs] instead of waited on forever.
     */
    fun await(
        client: IppClient,
        jobId: Int,
        pollMs: Long = 2_000,
        pendingTimeoutMs: Long = 180_000,
        totalTimeoutMs: Long = 900_000,
        now: () -> Long = System::currentTimeMillis,
        sleep: (Long) -> Unit = Thread::sleep,
        isStopped: () -> Boolean = { false },
    ): PrintOutcome {
        val start = now()
        var waitingSince = start
        var errors = 0
        while (true) {
            if (isStopped()) return PrintOutcome.Failed("HIMMER app was stopped before the printer finished")
            val info = try {
                client.getJob(jobId).also { errors = 0 }
            } catch (e: IppException) {
                if (++errors >= 5) return PrintOutcome.Failed("Lost contact with the printer: ${e.message}")
                sleep(pollMs)
                continue
            } catch (e: IOException) {
                if (++errors >= 5) return PrintOutcome.Failed("Lost contact with the printer")
                sleep(pollMs)
                continue
            }
            if (info == null) return PrintOutcome.Printed
            val reasonText = describe(info.reasons)
            when (info.state) {
                IppJobState.COMPLETED -> return PrintOutcome.Printed
                IppJobState.CANCELED -> return PrintOutcome.Failed("Print was cancelled at the printer")
                IppJobState.ABORTED -> return PrintOutcome.Failed(reasonText.ifEmpty { "The printer aborted the job" })
                IppJobState.PROCESSING -> waitingSince = now() // actively printing: keep waiting
                else -> if (now() - waitingSince > pendingTimeoutMs) {
                    client.cancelJob(jobId)
                    return PrintOutcome.Failed(reasonText.ifEmpty { "Printer did not start the job in time" })
                }
            }
            if (now() - start > totalTimeoutMs) {
                client.cancelJob(jobId)
                return PrintOutcome.Failed(reasonText.ifEmpty { "Printing took too long" })
            }
            sleep(pollMs)
        }
    }
}
