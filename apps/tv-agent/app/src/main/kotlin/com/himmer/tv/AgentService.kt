package com.himmer.tv

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.media.MediaPlayer
import android.os.IBinder
import android.os.PowerManager
import com.himmer.tv.core.IppClient
import com.himmer.tv.core.IppException
import com.himmer.tv.core.JobOptions
import com.himmer.tv.core.JobSpec
import com.himmer.tv.core.JobWatcher
import com.himmer.tv.core.PrintOutcome
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

private class Revoked : Exception()

/**
 * The print node: one thread pulls paid jobs and prints them over IPP, a second thread sends the heartbeat,
 * so a long print never makes the shop look offline. Outbound connections only, no server on the box.
 */
class AgentService : Service() {
    private lateinit var prefs: Prefs
    private lateinit var version: String
    private var wakeLock: PowerManager.WakeLock? = null
    @Volatile private var running = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(1, notification())
        if (!running) {
            running = true
            prefs = Prefs(this)
            version = packageManager.getPackageInfo(packageName, 0).versionName ?: "1.0.0"
            wakeLock = (getSystemService(POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "himmer:agent").apply { acquire() }
            // A crash can leave a customer's document behind; remove anything old at start-up.
            jobsDir().listFiles()?.forEach { it.delete() }
            Thread(::jobLoop, "himmer-jobs").start()
            Thread(::heartbeatLoop, "himmer-heartbeat").start()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        wakeLock?.let { if (it.isHeld) it.release() }
        super.onDestroy()
    }

    private fun notification(): Notification {
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel("agent", "Print node", NotificationManager.IMPORTANCE_LOW))
        return Notification.Builder(this, "agent")
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle("HIMMER print node is running")
            .setOngoing(true)
            .build()
    }

    private fun jobsDir() = File(cacheDir, "jobs").apply { mkdirs() }

    private fun api() = HimmerApi(prefs.origin!!, prefs.token, version)

    private fun sleep(ms: Long) {
        val end = System.currentTimeMillis() + ms
        while (running && System.currentTimeMillis() < end) Thread.sleep(250)
    }

    /** The server said 401: the shop disconnected this box. Stop talking until the owner pairs again. */
    private fun revoked() {
        prefs.token = null
        AgentState.needsRepair = true
        AgentState.log("This TV was disconnected from the shop. Paste a new connection link.")
    }

    // ── Heartbeat ────────────────────────────────────────────

    private fun heartbeatLoop() {
        while (running) {
            if (prefs.paired) {
                try {
                    heartbeat()
                } catch (e: ApiError) {
                    if (e.code == 401) revoked() else AgentState.log("Heartbeat failed: ${e.message}")
                } catch (e: Exception) {
                    AgentState.log("Heartbeat error: ${e.javaClass.simpleName}")
                }
            }
            sleep(30_000)
        }
    }

    private fun heartbeat() {
        var status = "offline"
        val discovered = JSONArray()
        val address = prefs.printer
        if (address == null) {
            AgentState.printerStatus = "not set"
        } else {
            try {
                val info = IppClient(address).getPrinterInfo()
                status = info.heartbeatStatus
                val name = info.name ?: info.makeAndModel ?: "IPP Printer"
                prefs.printerName = name
                discovered.put(entry(name, info.makeAndModel, true, status))
            } catch (e: Exception) {
                // Keep the last known name so the dashboard can still list it, but as unavailable.
                prefs.printerName?.let { discovered.put(entry(it, null, false, "offline")) }
            }
            AgentState.printerStatus = status
        }
        api().heartbeat(status, discovered)
    }

    private fun entry(name: String, driver: String?, available: Boolean, status: String) = JSONObject()
        .put("name", name).put("driver", driver ?: JSONObject.NULL)
        .put("isDefault", true).put("available", available).put("status", status)

    // ── Job loop ─────────────────────────────────────────────

    private fun jobLoop() {
        var backoff = 2_000L
        while (running) {
            try {
                if (!prefs.paired || prefs.printer == null) { sleep(3_000); continue }
                recoverInflight()
                if (!flushPending()) { sleep(backoff); backoff = (backoff * 2).coerceAtMost(60_000); continue }
                if (!pollOnce()) sleep(1_000)
                backoff = 2_000
            } catch (e: Revoked) {
                revoked()
            } catch (e: ApiError) {
                if (e.code == 401) revoked() else AgentState.log("Server problem: ${e.message}")
                sleep(backoff); backoff = (backoff * 2).coerceAtMost(60_000)
            } catch (e: InterruptedException) {
                return
            } catch (e: Exception) {
                AgentState.log("Error: ${e.javaClass.simpleName}")
                sleep(backoff); backoff = (backoff * 2).coerceAtMost(60_000)
            }
        }
    }

    /** Returns true when a job was handled. */
    private fun pollOnce(): Boolean {
        val data = api().nextJob()
        val anns = data.optJSONArray("announcements")
        if (anns != null && anns.length() > 0) {
            // Payment-failed notices: acknowledge so the server stops resending them.
            api().ack((0 until anns.length()).mapNotNull { anns.optJSONObject(it)?.optString("id")?.ifEmpty { null } })
        }
        val job = data.optJSONObject("job") ?: return false
        handleJob(job)
        return true
    }

    private fun handleJob(j: JSONObject) {
        val spec = HimmerApi.parseJob(j)
        if (!ID.matches(spec.id)) { AgentState.log("Ignoring job with a bad id"); return }
        val tag = spec.id.take(8)
        val simulate = j.optString("simulateFail").takeIf { it.isNotEmpty() && it != "none" && it != "null" }
        AgentState.lastJob = "Job $tag: received"
        AgentState.log("[$tag] Paid job received")
        playDing()

        val options = try {
            JobOptions.build(spec)
        } catch (e: IllegalArgumentException) {
            return finish(spec.id, tag, "print_failed", e.message ?: "Invalid print options")
        }
        options.dropped.forEach { AgentState.log("[$tag] Not applied: $it") }
        val url = spec.downloadUrl ?: return finish(spec.id, tag, "print_failed", "No download URL")

        val file = File(jobsDir(), "${spec.id}.pdf")
        try {
            try {
                api().download(url, file)
            } catch (e: Exception) {
                // The message can contain the signed URL; log the type only.
                AgentState.log("[$tag] Download failed (${e.javaClass.simpleName})")
                return finish(spec.id, tag, "print_failed", "File download failed")
            }
            // Never print before the server accepts "printing". If this throws, the job is retried on the next poll.
            api().status(spec.id, "printing")
            AgentState.lastJob = "Job $tag: printing"
            if (simulate != null) return finish(spec.id, tag, "print_failed", simulate)

            prefs.inflight = JSONObject().put("id", spec.id).toString()
            val client = IppClient(prefs.printer!!)
            val outcome = try {
                val info = client.getPrinterInfo()
                if (!info.acceptsPdf) {
                    PrintOutcome.Failed("This printer does not accept PDF over IPP (it lists: ${info.documentFormats.take(6).joinToString()})")
                } else {
                    val printerJobId = client.printPdf(file, "HIMMER $tag", options.attributes)
                    prefs.inflight = JSONObject().put("id", spec.id).put("printerJobId", printerJobId).toString()
                    file.delete() // the printer has the document; do not keep a customer's file
                    AgentState.log("[$tag] Sent to printer")
                    JobWatcher.await(client, printerJobId, isStopped = { !running })
                }
            } catch (e: IppException) {
                PrintOutcome.Failed(e.message ?: "Printer error")
            } catch (e: java.io.IOException) {
                PrintOutcome.Failed("Printer error: ${e.javaClass.simpleName}")
            }
            when (outcome) {
                is PrintOutcome.Printed -> finish(spec.id, tag, "printed", null)
                is PrintOutcome.Failed -> finish(spec.id, tag, "print_failed", outcome.reason)
            }
        } finally {
            file.delete()
        }
    }

    /** Saves the final status first, then tells the server; a failed report is retried before the next poll. */
    private fun finish(id: String, tag: String, status: String, reason: String?) {
        prefs.pending = JSONObject().put("id", id).put("status", status).put("reason", reason ?: JSONObject.NULL).toString()
        prefs.inflight = null
        AgentState.lastJob = "Job $tag: " + if (status == "printed") "printed" else "failed - ${reason ?: ""}"
        AgentState.log("[$tag] $status" + (reason?.let { " ($it)" } ?: ""))
        flushPending()
    }

    /** True when nothing is left to report. 4xx answers other than 401/408/429 mean the server will never accept it. */
    private fun flushPending(): Boolean {
        val raw = prefs.pending ?: return true
        val p = JSONObject(raw)
        return try {
            api().status(p.getString("id"), p.getString("status"), if (p.isNull("reason")) null else p.getString("reason"))
            prefs.pending = null
            true
        } catch (e: ApiError) {
            when {
                e.code == 401 -> throw Revoked()
                e.code in 400..499 && e.code != 408 && e.code != 429 -> {
                    AgentState.log("Server refused status (${e.code}); dropping it")
                    prefs.pending = null
                    true
                }
                else -> { AgentState.log("Could not report status yet: ${e.message}"); false }
            }
        }
    }

    /** After a restart: ask the printer about the job that was in flight, or fail it so it is refunded. */
    private fun recoverInflight() {
        val raw = prefs.inflight ?: return
        val o = JSONObject(raw)
        val id = o.getString("id")
        val tag = id.take(8)
        val printerJobId = o.optInt("printerJobId", -1)
        if (printerJobId < 0) {
            return finish(id, tag, "print_failed", "The TV app restarted before the printer accepted the job")
        }
        val outcome = try {
            JobWatcher.await(IppClient(prefs.printer!!), printerJobId, isStopped = { !running })
        } catch (e: Exception) {
            PrintOutcome.Failed("Could not check the job with the printer after a restart")
        }
        when (outcome) {
            is PrintOutcome.Printed -> finish(id, tag, "printed", null)
            is PrintOutcome.Failed -> finish(id, tag, "print_failed", outcome.reason)
        }
    }

    private fun playDing() {
        runCatching {
            MediaPlayer.create(this, R.raw.ding)?.apply {
                setOnCompletionListener { it.release() }
                start()
            }
        }
    }

    companion object {
        private val ID = Regex("[0-9a-fA-F-]{36}")
    }
}
