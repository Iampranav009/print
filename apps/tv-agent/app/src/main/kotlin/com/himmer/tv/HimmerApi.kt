package com.himmer.tv

import com.himmer.tv.core.JobSpec
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** code 0 = network trouble (retry); 401 = token revoked; other codes are the server's answer. */
class ApiError(val code: Int, message: String) : IOException(message)

class PairResult(val agentToken: String, val shopName: String)

/** The same HTTP calls as apps/agent/agent.py, nothing more. Every call goes to https only. */
class HimmerApi(private val origin: String, private val token: String?, private val version: String) {
    init {
        require(origin.startsWith("https://")) { "HIMMER server address must be https" }
    }

    private fun call(method: String, path: String, body: JSONObject?, readTimeoutMs: Int = 20_000): String {
        val conn = URL(origin + path).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 15_000
            conn.readTimeout = readTimeoutMs
            conn.setRequestProperty("User-Agent", "HimmerTV/$version")
            conn.setRequestProperty("Accept", "application/json")
            if (token != null) conn.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.use { it.readBytes().toString(Charsets.UTF_8) } ?: ""
            if (code !in 200..299) {
                val reason = runCatching { JSONObject(text).optString("error") }.getOrDefault("").ifEmpty { "HTTP $code" }
                throw ApiError(code, reason)
            }
            return text
        } catch (e: ApiError) {
            throw e
        } catch (e: IOException) {
            throw ApiError(0, "Network error (${e.javaClass.simpleName})")
        } finally {
            conn.disconnect()
        }
    }

    fun heartbeat(printerStatus: String, discovered: JSONArray) {
        call(
            "POST", "/api/agent/heartbeat",
            JSONObject().put("printerStatus", printerStatus).put("agentVersion", version).put("discoveredPrinters", discovered),
        )
    }

    /** Long-polls up to [waitSeconds] for the next paid job. Returns the raw response ({job, announcements}). */
    fun nextJob(waitSeconds: Int = 3): JSONObject =
        JSONObject(call("GET", "/api/agent/jobs/next?wait=$waitSeconds", null, (waitSeconds + 15) * 1000))

    fun status(jobId: String, status: String, reason: String? = null) {
        val body = JSONObject().put("status", status)
        if (reason != null) body.put("reason", reason.take(500))
        call("POST", "/api/agent/jobs/$jobId/status", body)
    }

    fun ack(ids: List<String>) {
        if (ids.isEmpty()) return
        call("POST", "/api/agent/announcements/ack", JSONObject().put("ids", JSONArray(ids)))
    }

    /** Downloads a signed https URL to [dest] (no auth header: it is a different host). Checks it is really a PDF. */
    fun download(url: String, dest: File) {
        require(url.startsWith("https://")) { "Document link is not https" }
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = 15_000
            conn.readTimeout = 60_000
            if (conn.responseCode != 200) throw IOException("HTTP ${conn.responseCode}")
            var total = 0L
            FileOutputStream(dest).use { out ->
                conn.inputStream.use { input ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > MAX_PDF_BYTES) throw IOException("Document too large")
                        out.write(buf, 0, n)
                    }
                }
            }
            val head = dest.inputStream().use { ByteArray(5).also { b -> it.read(b) } }
            if (String(head, Charsets.ISO_8859_1) != "%PDF-") throw IOException("Document is not a PDF")
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        const val MAX_PDF_BYTES = 100L * 1024 * 1024

        fun pair(origin: String, linkToken: String, version: String): PairResult {
            val text = HimmerApi(origin, null, version).call("POST", "/api/agent/pair", JSONObject().put("token", linkToken))
            val o = JSONObject(text)
            return PairResult(o.getString("agentToken"), o.optString("shopName", "Your shop"))
        }

        private fun JSONObject.str(key: String): String? = if (isNull(key)) null else optString(key).ifEmpty { null }

        fun parseJob(j: JSONObject): JobSpec {
            val fin = j.optJSONArray("finishings")
            return JobSpec(
                id = j.getString("id"),
                status = j.optString("status"),
                downloadUrl = j.str("downloadUrl"),
                fileMime = j.str("fileMime"),
                copies = j.optInt("copies", 1),
                color = j.optBoolean("color", false),
                orientation = j.str("orientation") ?: "portrait",
                paper = j.str("paper") ?: "A4",
                duplex = j.optBoolean("duplex", false),
                duplexEdge = j.str("duplexEdge") ?: "long",
                pageRange = j.str("pageRange"),
                numberUp = j.optInt("numberUp", 1),
                collate = j.optBoolean("collate", true),
                quality = j.str("quality") ?: "normal",
                mediaType = j.str("mediaType") ?: "plain",
                reverse = j.optBoolean("reverse", false),
                scaling = j.str("scaling") ?: "none",
                finishings = (0 until (fin?.length() ?: 0)).mapNotNull { fin?.optString(it)?.ifEmpty { null } },
                pricePaise = j.optInt("pricePaise", 0),
            )
        }
    }
}
