package com.himmer.tv.core

import com.sun.net.httpserver.HttpServer
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.InetSocketAddress
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PairingLinkTest {
    private val token = "a1".repeat(32)

    @Test fun acceptsRealLink() {
        val link = PairingLinks.parse("  https://himmer.in/agent/connect#$token \n")
        assertEquals("https://himmer.in", link.origin)
        assertEquals(token, link.token)
    }

    @Test fun acceptsWww() = assertEquals("https://www.himmer.in", PairingLinks.parse("https://www.himmer.in/agent/connect#$token").origin)

    @Test fun rejectsBadLinks() {
        listOf(
            "",
            "http://himmer.in/agent/connect#$token",
            "https://evil.com/agent/connect#$token",
            "https://himmer.in.evil.com/agent/connect#$token",
            "https://himmer.in@evil.com/agent/connect#$token",
            "https://user:pw@himmer.in/agent/connect#$token",
            "https://himmer.in:8443/agent/connect#$token",
            "https://himmer.in/other#$token",
            "https://himmer.in/agent/connect?x=1#$token",
            "https://himmer.in/agent/connect",
            "https://himmer.in/agent/connect#abc",
            "https://himmer.in/agent/connect#${token.uppercase()}",
        ).forEach { assertFailsWith<IllegalArgumentException>(it) { PairingLinks.parse(it) } }
    }
}

class PrinterEndpointTest {
    @Test fun bareIp() {
        val e = PrinterEndpoints.parse("192.168.1.50")
        assertEquals("http://192.168.1.50:631/ipp/print", e.httpUrl)
        assertEquals("ipp://192.168.1.50:631/ipp/print", e.ippUri)
    }

    @Test fun ippSchemeAndPath() {
        val e = PrinterEndpoints.parse("ipp://printer.local/ipp")
        assertEquals("http://printer.local:631/ipp", e.httpUrl)
        assertEquals("ipp://printer.local:631/ipp", e.ippUri)
    }

    @Test fun hostPortOnly() = assertEquals("http://10.0.0.2:9631/ipp/print", PrinterEndpoints.parse("10.0.0.2:9631").httpUrl)

    @Test fun tls() = assertEquals("ipps://p.local:631/ipp/print", PrinterEndpoints.parse("ipps://p.local").ippUri)

    @Test fun rejects() {
        listOf("", "  ", "ftp://x", "10.0.0.1 /x", "file:///etc/passwd").forEach {
            assertFailsWith<IllegalArgumentException>(it) { PrinterEndpoints.parse(it) }
        }
    }
}

class JobOptionsTest {
    private fun spec(block: (JobSpec) -> JobSpec = { it }) = block(JobSpec(id = "j1", status = "dispatched", downloadUrl = "https://x"))
    private fun IppJobOptions.get(name: String) = attributes.firstOrNull { it.name == name }

    @Test fun defaults() {
        val o = JobOptions.build(spec())
        assertEquals(1, o.get("copies")!!.asInt())
        assertEquals("monochrome", o.get("print-color-mode")!!.asString())
        assertEquals("one-sided", o.get("sides")!!.asString())
        assertEquals("iso_a4_210x297mm", o.get("media")!!.asString())
        assertEquals(3, o.get("orientation-requested")!!.asInt())
        assertEquals("auto-fit", o.get("print-scaling")!!.asString())
        assertNull(o.get("page-ranges"))
        assertNull(o.get("number-up"))
        assertNull(o.get("sheet-collate"))
    }

    @Test fun everything() {
        val o = JobOptions.build(
            spec { it.copy(copies = 500, color = true, duplex = true, duplexEdge = "short", paper = "a3", orientation = "landscape",
                pageRange = "1-3,5", numberUp = 2, collate = false, quality = "high", scaling = "fit-to-page",
                finishings = listOf("staple", "nonsense"), mediaType = "glossy", reverse = true) },
        )
        assertEquals(99, o.get("copies")!!.asInt())
        assertEquals("color", o.get("print-color-mode")!!.asString())
        assertEquals("two-sided-short-edge", o.get("sides")!!.asString())
        assertEquals("iso_a3_297x420mm", o.get("media")!!.asString())
        assertEquals(4, o.get("orientation-requested")!!.asInt())
        assertEquals(2, o.get("page-ranges")!!.values.size)
        assertEquals(2, o.get("number-up")!!.asInt())
        assertEquals("uncollated", o.get("sheet-collate")!!.asString())
        assertEquals(5, o.get("print-quality")!!.asInt())
        assertEquals("fit", o.get("print-scaling")!!.asString())
        assertEquals(4, o.get("finishings")!!.asInt())
        assertEquals(2, o.dropped.size)
    }

    @Test fun rejectsBadInput() {
        assertFailsWith<IllegalArgumentException> { JobOptions.build(spec { it.copy(pageRange = "3-1") }) }
        assertFailsWith<IllegalArgumentException> { JobOptions.build(spec { it.copy(pageRange = "1;rm") }) }
        assertFailsWith<IllegalArgumentException> { JobOptions.build(spec { it.copy(paper = "poster") }) }
        assertEquals("1-3,5", JobOptions.validatePageRange(" 1-3,5 "))
        assertNull(JobOptions.validatePageRange(" "))
    }
}

class IppCodecTest {
    @Test fun roundTripWithMultiValue() {
        val bytes = IppCodec.encodeRequest(
            IppOp.PRINT_JOB, 7,
            listOf(IppAttribute.charset("attributes-charset", "utf-8"), IppAttribute.uri("printer-uri", "ipp://h:631/ipp/print")),
            listOf(IppAttribute.enum("finishings", 4, 5), IppAttribute.rangesOfInteger("page-ranges", listOf(1 to 3, 5 to 5))),
        )
        val m = IppCodec.decode(bytes)
        assertEquals(IppOp.PRINT_JOB, m.code)
        assertEquals(7, m.requestId)
        assertEquals(bytes.size, m.dataOffset)
        assertEquals("ipp://h:631/ipp/print", m.find("printer-uri")!!.asString())
        val fin = m.find("finishings", IppTag.JOB_ATTRIBUTES)!!
        assertEquals(listOf(4, 5), listOf(fin.asInt(0), fin.asInt(1)))
        assertEquals(2, m.find("page-ranges")!!.values.size)
    }

    @Test fun knownBytesForSimpleRequest() {
        val bytes = IppCodec.encodeRequest(IppOp.GET_PRINTER_ATTRIBUTES, 1, listOf(IppAttribute.charset("attributes-charset", "utf-8")))
        val expected = byteArrayOf(1, 1, 0, 0x0B, 0, 0, 0, 1, 0x01, 0x47, 0, 18) + "attributes-charset".toByteArray() +
            byteArrayOf(0, 5) + "utf-8".toByteArray() + byteArrayOf(0x03)
        assertContentEquals(expected, bytes)
    }

    @Test fun rejectsTruncated() {
        assertFailsWith<IppException> { IppCodec.decode(byteArrayOf(1, 1, 0)) }
        val good = IppCodec.encodeRequest(IppOp.PRINT_JOB, 1, listOf(IppAttribute.charset("attributes-charset", "utf-8")))
        assertFailsWith<IppException> { IppCodec.decode(good.copyOf(good.size - 3)) }
    }
}

/** A fake printer: decodes real requests and answers like a minimal IPP printer. */
class FakePrinter(
    private val formats: List<String> = listOf("application/pdf", "image/jpeg"),
    private val jobStates: MutableList<Int> = mutableListOf(IppJobState.PROCESSING, IppJobState.COMPLETED),
) {
    val received = mutableListOf<IppMessage>()
    var documentBytes: ByteArray? = null
    private val server: HttpServer = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    val port get() = server.address.port

    private fun response(code: Int, id: Int, vararg attrs: IppAttribute): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(byteArrayOf(1, 1, (code shr 8).toByte(), code.toByte(), 0, 0, (id shr 8).toByte(), id.toByte()))
        out.write(0x01)
        fun put(a: IppAttribute) = a.values.forEachIndexed { i, v ->
            out.write(a.tag); val n = if (i == 0) a.name.toByteArray() else ByteArray(0)
            out.write(byteArrayOf(0, n.size.toByte())); out.write(n); out.write(byteArrayOf((v.size shr 8).toByte(), v.size.toByte())); out.write(v)
        }
        put(IppAttribute.charset("attributes-charset", "utf-8")); put(IppAttribute.language("attributes-natural-language", "en"))
        if (attrs.isNotEmpty()) { out.write(0x02); attrs.forEach(::put) }
        out.write(0x03)
        return out.toByteArray()
    }

    init {
        server.createContext("/ipp/print") { ex ->
            val body = ex.requestBody.readBytes()
            val msg = IppCodec.decode(body)
            received += msg
            val reply = when (msg.code) {
                IppOp.GET_PRINTER_ATTRIBUTES -> response(0, msg.requestId,
                    IppAttribute.enum("printer-state", 3), IppAttribute.keyword("printer-state-reasons", "media-empty-error"),
                    IppAttribute.name("printer-name", "Fake"), IppAttribute.text("printer-make-and-model", "Fake LaserJet"),
                    IppAttribute.keywords("document-format-supported", formats).let { IppAttribute("document-format-supported", IppTag.MIME_MEDIA_TYPE, formats.map { f -> f.toByteArray() }) })
                IppOp.PRINT_JOB -> { documentBytes = body.copyOfRange(msg.dataOffset, body.size); response(0, msg.requestId, IppAttribute.integer("job-id", 42)) }
                IppOp.GET_JOB_ATTRIBUTES ->
                    if (jobStates.isEmpty()) response(0x0406, msg.requestId)
                    else response(0, msg.requestId, IppAttribute.enum("job-state", jobStates.removeAt(0)), IppAttribute.keyword("job-state-reasons", "none"))
                else -> response(0x0501, msg.requestId)
            }
            ex.responseHeaders.add("Content-Type", "application/ipp")
            ex.sendResponseHeaders(200, reply.size.toLong()); ex.responseBody.use { it.write(reply) }
        }
        server.start()
    }

    fun stop() = server.stop(0)
}

private fun IppAttribute.Companion.text(name: String, v: String) = IppAttribute(name, IppTag.TEXT, listOf(v.toByteArray()))

class IppClientTest {
    @Test fun printerInfoAndStatusMapping() {
        val p = FakePrinter()
        try {
            val info = IppClient("127.0.0.1:${p.port}").getPrinterInfo()
            assertEquals("Fake", info.name)
            assertEquals("Fake LaserJet", info.makeAndModel)
            assertTrue(info.acceptsPdf)
            assertEquals("out_of_paper", info.heartbeatStatus)
        } finally { p.stop() }
    }

    @Test fun detectsNoPdfSupport() {
        val p = FakePrinter(formats = listOf("image/urf", "image/jpeg"))
        try { assertEquals(false, IppClient("127.0.0.1:${p.port}").getPrinterInfo().acceptsPdf) } finally { p.stop() }
    }

    @Test fun printsPdfEndToEnd() {
        val p = FakePrinter()
        val pdf = File.createTempFile("job", ".pdf").apply { writeBytes(ByteArray(100_000) { (it % 251).toByte() }); deleteOnExit() }
        try {
            val client = IppClient("127.0.0.1:${p.port}")
            val options = JobOptions.build(JobSpec("j1", "dispatched", "https://x", copies = 2, color = true, pageRange = "2-3"))
            val jobId = client.printPdf(pdf, "notes.pdf", options.attributes)
            assertEquals(42, jobId)
            assertContentEquals(pdf.readBytes(), p.documentBytes)
            val req = p.received.single { it.code == IppOp.PRINT_JOB }
            assertEquals("application/pdf", req.find("document-format")!!.asString())
            assertEquals("ipp://127.0.0.1:${p.port}/ipp/print", req.find("printer-uri")!!.asString())
            assertEquals(2, req.find("copies", IppTag.JOB_ATTRIBUTES)!!.asInt())
            assertEquals("color", req.find("print-color-mode", IppTag.JOB_ATTRIBUTES)!!.asString())
            assertNotNull(req.find("page-ranges", IppTag.JOB_ATTRIBUTES))

            assertEquals(PrintOutcome.Printed, JobWatcher.await(client, jobId, sleep = {}))
        } finally { p.stop() }
    }

    @Test fun jobNotFoundMeansPrinted() {
        val p = FakePrinter(jobStates = mutableListOf())
        try { assertEquals(PrintOutcome.Printed, JobWatcher.await(IppClient("127.0.0.1:${p.port}"), 42, sleep = {})) } finally { p.stop() }
    }

    @Test fun abortedJobFails() {
        val p = FakePrinter(jobStates = mutableListOf(IppJobState.ABORTED))
        try {
            val out = JobWatcher.await(IppClient("127.0.0.1:${p.port}"), 42, sleep = {})
            assertTrue(out is PrintOutcome.Failed)
        } finally { p.stop() }
    }

    @Test fun stuckPendingJobIsCancelled() {
        val p = FakePrinter(jobStates = MutableList(50) { IppJobState.PENDING })
        try {
            var t = 0L
            val out = JobWatcher.await(IppClient("127.0.0.1:${p.port}"), 42, now = { t }, sleep = { t += it + 60_000 })
            assertTrue(out is PrintOutcome.Failed, out.toString())
            assertTrue(p.received.any { it.code == IppOp.CANCEL_JOB })
        } finally { p.stop() }
    }

    @Test fun unreachablePrinterGivesClearError() {
        val e = assertFailsWith<IppException> { IppClient("127.0.0.1:1", timeoutMs = 500).getPrinterInfo() }
        assertTrue(e.message!!.contains("Cannot reach the printer"))
    }
}
