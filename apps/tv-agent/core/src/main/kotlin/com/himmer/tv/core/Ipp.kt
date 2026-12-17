package com.himmer.tv.core

import java.io.ByteArrayOutputStream
import java.nio.charset.StandardCharsets

/**
 * A tiny IPP/1.1 (RFC 8010 / 8011) encoder and decoder. IPP is the standard "print over the network"
 * protocol that nearly every Wi-Fi/Ethernet printer speaks (AirPrint, Mopria, IPP Everywhere). It is
 * vendor-neutral, so we stay inside HIMMER's rule of no vendor print SDKs.
 *
 * Pure Kotlin/JDK on purpose: no Android classes, so it can be unit tested on a laptop.
 */
object IppTag {
    // delimiter tags
    const val OPERATION_ATTRIBUTES = 0x01
    const val JOB_ATTRIBUTES = 0x02
    const val END_OF_ATTRIBUTES = 0x03
    const val PRINTER_ATTRIBUTES = 0x04

    // value tags
    const val INTEGER = 0x21
    const val BOOLEAN = 0x22
    const val ENUM = 0x23
    const val TEXT = 0x41
    const val NAME = 0x42
    const val KEYWORD = 0x44
    const val URI = 0x45
    const val CHARSET = 0x47
    const val NATURAL_LANGUAGE = 0x48
    const val MIME_MEDIA_TYPE = 0x49
    const val RANGE_OF_INTEGER = 0x33
}

object IppOp {
    const val PRINT_JOB = 0x0002
    const val CANCEL_JOB = 0x0008
    const val GET_JOB_ATTRIBUTES = 0x0009
    const val GET_PRINTER_ATTRIBUTES = 0x000B
}

/** One IPP attribute: a name, a value tag and one or more raw values (several values = a "1setOf"). */
class IppAttribute(val name: String, val tag: Int, val values: List<ByteArray>) {
    fun asInt(index: Int = 0): Int? {
        val v = values.getOrNull(index) ?: return null
        if (v.size != 4) return null
        return ((v[0].toInt() and 0xFF) shl 24) or ((v[1].toInt() and 0xFF) shl 16) or
            ((v[2].toInt() and 0xFF) shl 8) or (v[3].toInt() and 0xFF)
    }

    fun asString(index: Int = 0): String? = values.getOrNull(index)?.toString(StandardCharsets.UTF_8)

    fun strings(): List<String> = values.map { it.toString(StandardCharsets.UTF_8) }

    override fun toString(): String = "$name(0x${tag.toString(16)})=${strings()}"

    companion object {
        fun keyword(name: String, vararg v: String) = text(name, IppTag.KEYWORD, v.toList())
        fun keywords(name: String, v: List<String>) = text(name, IppTag.KEYWORD, v)
        fun uri(name: String, v: String) = text(name, IppTag.URI, listOf(v))
        fun charset(name: String, v: String) = text(name, IppTag.CHARSET, listOf(v))
        fun language(name: String, v: String) = text(name, IppTag.NATURAL_LANGUAGE, listOf(v))
        fun mime(name: String, v: String) = text(name, IppTag.MIME_MEDIA_TYPE, listOf(v))
        fun name(name: String, v: String) = text(name, IppTag.NAME, listOf(v))

        fun integer(name: String, v: Int) = IppAttribute(name, IppTag.INTEGER, listOf(int32(v)))
        fun enum(name: String, vararg v: Int) = IppAttribute(name, IppTag.ENUM, v.map { int32(it) })

        fun rangesOfInteger(name: String, ranges: List<Pair<Int, Int>>) =
            IppAttribute(name, IppTag.RANGE_OF_INTEGER, ranges.map { int32(it.first) + int32(it.second) })

        private fun text(name: String, tag: Int, v: List<String>) =
            IppAttribute(name, tag, v.map { it.toByteArray(StandardCharsets.UTF_8) })

        internal fun int32(v: Int): ByteArray =
            byteArrayOf((v ushr 24).toByte(), (v ushr 16).toByte(), (v ushr 8).toByte(), v.toByte())
    }
}

class IppGroup(val tag: Int, val attributes: List<IppAttribute>) {
    fun find(name: String): IppAttribute? = attributes.firstOrNull { it.name == name }
}

/** A decoded IPP message. For a response [code] is the status code; for a request it is the operation id. */
class IppMessage(
    val code: Int,
    val requestId: Int,
    val groups: List<IppGroup>,
    /** Offset in the original bytes where the document data (if any) starts. */
    val dataOffset: Int,
) {
    fun find(name: String, group: Int? = null): IppAttribute? =
        groups.asSequence().filter { group == null || it.tag == group }.mapNotNull { it.find(name) }.firstOrNull()

    /** IPP success codes are 0x0000..0x00FF (e.g. 0x0001 = ok-ignored-or-substituted-attributes). */
    val isSuccess: Boolean get() = code in 0x0000..0x00FF
}

class IppException(message: String, val statusCode: Int? = null, cause: Throwable? = null) :
    Exception(message, cause)

object IppCodec {
    private const val VERSION_MAJOR = 1
    private const val VERSION_MINOR = 1

    /** Build the header of a request. Document bytes (for Print-Job) are appended by the caller. */
    fun encodeRequest(
        operation: Int,
        requestId: Int,
        operationAttributes: List<IppAttribute>,
        jobAttributes: List<IppAttribute> = emptyList(),
    ): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(VERSION_MAJOR)
        out.write(VERSION_MINOR)
        writeShort(out, operation)
        writeInt(out, requestId)
        writeGroup(out, IppTag.OPERATION_ATTRIBUTES, operationAttributes)
        if (jobAttributes.isNotEmpty()) writeGroup(out, IppTag.JOB_ATTRIBUTES, jobAttributes)
        out.write(IppTag.END_OF_ATTRIBUTES)
        return out.toByteArray()
    }

    private fun writeGroup(out: ByteArrayOutputStream, groupTag: Int, attrs: List<IppAttribute>) {
        out.write(groupTag)
        for (attr in attrs) {
            attr.values.forEachIndexed { i, value ->
                out.write(attr.tag)
                // Extra values of the same attribute are written with an empty name (RFC 8010 3.1.3).
                val nameBytes = if (i == 0) attr.name.toByteArray(StandardCharsets.UTF_8) else ByteArray(0)
                writeShort(out, nameBytes.size)
                out.write(nameBytes)
                writeShort(out, value.size)
                out.write(value)
            }
        }
    }

    private fun writeShort(out: ByteArrayOutputStream, v: Int) {
        out.write((v ushr 8) and 0xFF)
        out.write(v and 0xFF)
    }

    private fun writeInt(out: ByteArrayOutputStream, v: Int) {
        writeShort(out, v ushr 16)
        writeShort(out, v and 0xFFFF)
    }

    /** Decode a request or response. Throws [IppException] on malformed input. */
    fun decode(bytes: ByteArray): IppMessage {
        if (bytes.size < 9) throw IppException("IPP message too short (${bytes.size} bytes)")
        var pos = 2 // skip version
        val code = u16(bytes, pos); pos += 2
        val requestId = (u16(bytes, pos) shl 16) or u16(bytes, pos + 2); pos += 4

        val groups = ArrayList<IppGroup>()
        var currentTag = -1
        var current = ArrayList<IppAttribute>()
        var lastAttr: MutableList<ByteArray>? = null
        var lastName = ""
        var lastTag = 0
        val finished = ArrayList<IppAttribute>()

        fun closeGroup() {
            if (currentTag != -1) groups.add(IppGroup(currentTag, ArrayList(current)))
            current = ArrayList()
        }

        while (true) {
            if (pos >= bytes.size) throw IppException("IPP message ended before end-of-attributes")
            val tag = bytes[pos].toInt() and 0xFF
            pos++
            if (tag <= 0x0F) { // delimiter tag
                if (lastAttr != null) {
                    current.add(IppAttribute(lastName, lastTag, lastAttr)); lastAttr = null
                }
                closeGroup()
                if (tag == IppTag.END_OF_ATTRIBUTES) break
                currentTag = tag
                continue
            }
            if (pos + 2 > bytes.size) throw IppException("Truncated IPP attribute")
            val nameLen = u16(bytes, pos); pos += 2
            if (pos + nameLen + 2 > bytes.size) throw IppException("Truncated IPP attribute name")
            val name = String(bytes, pos, nameLen, StandardCharsets.UTF_8); pos += nameLen
            val valueLen = u16(bytes, pos); pos += 2
            if (pos + valueLen > bytes.size) throw IppException("Truncated IPP attribute value")
            val value = bytes.copyOfRange(pos, pos + valueLen); pos += valueLen

            if (nameLen == 0 && lastAttr != null) {
                lastAttr.add(value) // another value of the previous attribute
            } else {
                if (lastAttr != null) current.add(IppAttribute(lastName, lastTag, lastAttr))
                lastAttr = mutableListOf(value)
                lastName = name
                lastTag = tag
            }
        }
        finished.clear()
        return IppMessage(code, requestId, groups, pos)
    }

    private fun u16(b: ByteArray, pos: Int): Int = ((b[pos].toInt() and 0xFF) shl 8) or (b[pos + 1].toInt() and 0xFF)

    fun statusName(code: Int): String = when (code) {
        0x0000 -> "successful-ok"
        0x0001 -> "successful-ok-ignored-or-substituted-attributes"
        0x0002 -> "successful-ok-conflicting-attributes"
        0x0400 -> "client-error-bad-request"
        0x0401 -> "client-error-forbidden"
        0x0402 -> "client-error-not-authenticated"
        0x0403 -> "client-error-not-authorized"
        0x0404 -> "client-error-not-possible"
        0x0405 -> "client-error-timeout"
        0x0406 -> "client-error-not-found"
        0x040A -> "client-error-document-format-not-supported"
        0x040B -> "client-error-attributes-or-values-not-supported"
        0x0500 -> "server-error-internal-error"
        0x0501 -> "server-error-operation-not-supported"
        0x0502 -> "server-error-service-unavailable"
        0x0505 -> "server-error-device-error"
        0x0506 -> "server-error-temporary-error"
        0x0507 -> "server-error-not-accepting-jobs"
        0x0508 -> "server-error-busy"
        else -> "ipp-status-0x" + code.toString(16)
    }
}
