package com.himmer.tv.core

import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.util.concurrent.atomic.AtomicInteger

/** Where a printer lives: the http(s) URL we POST to, and the matching ipp(s):// URI IPP wants inside the message. */
data class PrinterEndpoint(val httpUrl: String, val ippUri: String)

object PrinterEndpoints {
    /** Accepts "192.168.1.50", "192.168.1.50:631/ipp/print", "ipp://printer.local/ipp/print", "http://...". */
    fun parse(input: String): PrinterEndpoint {
        val raw = input.trim()
        require(raw.isNotEmpty()) { "Enter the printer's IP address, for example 192.168.1.50" }
        require(raw.none { it.isISOControl() || it.isWhitespace() }) { "The printer address must not contain spaces." }
        val withScheme = if ("://" in raw) raw else "http://$raw"
        val uri = try {
            URI(withScheme)
        } catch (e: Exception) {
            throw IllegalArgumentException("That does not look like a printer address.")
        }
        val secure = when (uri.scheme?.lowercase()) {
            "http", "ipp" -> false
            "https", "ipps" -> true
            else -> throw IllegalArgumentException("Printer address must be an IP/host name, or start with ipp:// or http://")
        }
        val host = uri.host ?: throw IllegalArgumentException("Printer address has no host name.")
        // IPP's own default port is 631 for both plain and TLS; a bare http:// URL with no port still means 631 here.
        val port = if (uri.port == -1) 631 else uri.port
        val path = uri.rawPath.let { if (it.isNullOrEmpty() || it == "/") "/ipp/print" else it }
        return PrinterEndpoint(
            httpUrl = "${if (secure) "https" else "http"}://$host:$port$path",
            ippUri = "${if (secure) "ipps" else "ipp"}://$host:$port$path",
        )
    }
}

/** What the printer says about itself. */
class PrinterInfo(
    val state: Int?,
    val stateReasons: List<String>,
    val makeAndModel: String?,
    val name: String?,
    val documentFormats: List<String>,
) {
    /** True when we know the printer lists PDF; also true if it did not say (some omit the list). */
    val acceptsPdf: Boolean
        get() = documentFormats.isEmpty() || documentFormats.any { it.equals("application/pdf", ignoreCase = true) }

    /** One of the values HIMMER's heartbeat accepts: online, offline, paper_jam, out_of_paper. */
    val heartbeatStatus: String
        get() {
            val reasons = stateReasons.map { it.removeSuffix("-error").removeSuffix("-warning").removeSuffix("-report") }
            return when {
                reasons.any { it == "media-jam" || it == "jam" } -> "paper_jam"
                reasons.any { it == "media-empty" || it == "media-needed" } -> "out_of_paper"
                state == IppJobState.PRINTER_STOPPED || reasons.any { it == "offline" || it == "shutdown" } -> "offline"
                else -> "online"
            }
        }
}

object IppJobState {
    const val PENDING = 3
    const val PENDING_HELD = 4
    const val PROCESSING = 5
    const val PROCESSING_STOPPED = 6
    const val CANCELED = 7
    const val ABORTED = 8
    const val COMPLETED = 9
    const val PRINTER_STOPPED = 5 // printer-state "stopped" (printer-state uses 3 idle, 4 processing, 5 stopped)
}

class JobInfo(val state: Int?, val reasons: List<String>)

/** Talks IPP to one printer over HTTP. Blocking; call it from a background thread. */
class IppClient(
    printerAddress: String,
    private val userName: String = "himmer-tv",
    private val timeoutMs: Int = 20_000,
) {
    private val endpoint = PrinterEndpoints.parse(printerAddress)
    private val requestIds = AtomicInteger(1)

    val httpUrl: String get() = endpoint.httpUrl

    private fun baseOperationAttributes(): MutableList<IppAttribute> = mutableListOf(
        IppAttribute.charset("attributes-charset", "utf-8"),
        IppAttribute.language("attributes-natural-language", "en"),
        IppAttribute.uri("printer-uri", endpoint.ippUri),
    )

    fun getPrinterInfo(): PrinterInfo {
        val ops = baseOperationAttributes()
        ops += IppAttribute.name("requesting-user-name", userName)
        ops += IppAttribute.keywords(
            "requested-attributes",
            listOf("printer-state", "printer-state-reasons", "printer-make-and-model", "printer-name", "document-format-supported"),
        )
        val response = send(IppOp.GET_PRINTER_ATTRIBUTES, ops, emptyList(), null)
        requireSuccess(response, "reading printer status")
        return PrinterInfo(
            state = response.find("printer-state")?.asInt(),
            stateReasons = response.find("printer-state-reasons")?.strings() ?: emptyList(),
            makeAndModel = response.find("printer-make-and-model")?.asString(),
            name = response.find("printer-name")?.asString(),
            documentFormats = response.find("document-format-supported")?.strings() ?: emptyList(),
        )
    }

    /** Sends a PDF to the printer. Returns the printer's own job id. */
    fun printPdf(file: File, jobName: String, jobAttributes: List<IppAttribute>): Int {
        val ops = baseOperationAttributes()
        ops += IppAttribute.name("requesting-user-name", userName)
        ops += IppAttribute.name("job-name", jobName.take(200))
        ops += IppAttribute.mime("document-format", "application/pdf")
        val response = send(IppOp.PRINT_JOB, ops, jobAttributes, file)
        requireSuccess(response, "sending the document to the printer")
        return response.find("job-id")?.asInt()
            ?: throw IppException("The printer accepted the job but did not return a job number.")
    }

    /** Null when the printer no longer knows the job (many printers forget a job right after it finishes). */
    fun getJob(jobId: Int): JobInfo? {
        val ops = baseOperationAttributes()
        ops += IppAttribute.integer("job-id", jobId)
        ops += IppAttribute.name("requesting-user-name", userName)
        ops += IppAttribute.keywords("requested-attributes", listOf("job-state", "job-state-reasons"))
        val response = send(IppOp.GET_JOB_ATTRIBUTES, ops, emptyList(), null)
        if (response.code == 0x0406) return null // client-error-not-found
        requireSuccess(response, "checking the print job")
        return JobInfo(
            state = response.find("job-state")?.asInt(),
            reasons = response.find("job-state-reasons")?.strings() ?: emptyList(),
        )
    }

    fun cancelJob(jobId: Int) {
        val ops = baseOperationAttributes()
        ops += IppAttribute.integer("job-id", jobId)
        ops += IppAttribute.name("requesting-user-name", userName)
        // Best effort: the job may already be gone.
        runCatching { send(IppOp.CANCEL_JOB, ops, emptyList(), null) }
    }

    private fun requireSuccess(response: IppMessage, doing: String) {
        if (response.isSuccess) return
        val message = response.find("status-message")?.asString()
        throw IppException(
            "Printer refused ($doing): ${IppCodec.statusName(response.code)}" + (message?.let { " - $it" } ?: ""),
            response.code,
        )
    }

    private fun send(operation: Int, ops: List<IppAttribute>, job: List<IppAttribute>, document: File?): IppMessage {
        val head = IppCodec.encodeRequest(operation, requestIds.getAndIncrement(), ops, job)
        val docLength = document?.length() ?: 0L
        val conn = URL(endpoint.httpUrl).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = timeoutMs
            conn.readTimeout = timeoutMs.coerceAtLeast(60_000) // a printer can think for a while after receiving a big PDF
            conn.doOutput = true
            conn.useCaches = false
            conn.setRequestProperty("Content-Type", "application/ipp")
            conn.setRequestProperty("Accept", "application/ipp")
            // Fixed length: streams the file without loading it all in memory, and avoids chunked encoding, which some printers reject.
            conn.setFixedLengthStreamingMode(head.size + docLength)
            conn.outputStream.use { out ->
                out.write(head)
                if (document != null) {
                    FileInputStream(document).use { it.copyTo(out, 16 * 1024) }
                }
            }
            val code = conn.responseCode
            if (code != HttpURLConnection.HTTP_OK) {
                throw IppException("Printer answered HTTP $code (wrong printer address or path?)")
            }
            val body = conn.inputStream.use { it.readBytes() }
            return IppCodec.decode(body)
        } catch (e: IppException) {
            throw e
        } catch (e: IOException) {
            throw IppException("Cannot reach the printer at ${endpoint.httpUrl}: ${e.message ?: e.javaClass.simpleName}", cause = e)
        } finally {
            conn.disconnect()
        }
    }
}
