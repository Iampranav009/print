package com.himmer.tv.core

/**
 * A print job as the server hands it to the agent (GET /api/agent/jobs/next -> "job").
 * Field names follow that JSON; defaults match what the server treats as "normal".
 */
data class JobSpec(
    val id: String,
    val status: String,
    val downloadUrl: String?,
    val fileMime: String? = null,
    val copies: Int = 1,
    val color: Boolean = false,
    val orientation: String = "portrait",
    val paper: String = "A4",
    val duplex: Boolean = false,
    val duplexEdge: String = "long",
    val pageRange: String? = null,
    val numberUp: Int = 1,
    val collate: Boolean = true,
    val quality: String = "normal",
    val mediaType: String = "plain",
    val reverse: Boolean = false,
    val scaling: String = "none",
    val finishings: List<String> = emptyList(),
    val pricePaise: Int = 0,
)

/** IPP job attributes for a job, plus a list of options we could not honour (shown in the log). */
class IppJobOptions(val attributes: List<IppAttribute>, val dropped: List<String>)

/**
 * Turns a HIMMER job into standard IPP job attributes. Mirrors apps/agent/printing/cups_printer.py and
 * validation.py, but uses the IPP/PWG names a network printer understands directly (no CUPS in between).
 */
object JobOptions {
    private val PAGE_RANGE = Regex("^[1-9]\\d*(?:-[1-9]\\d*)?(?:,[1-9]\\d*(?:-[1-9]\\d*)?)*$")

    /** HIMMER paper name -> PWG media size name (PWG 5101.1). Anything else is rejected. */
    private val MEDIA = mapOf(
        "a3" to "iso_a3_297x420mm",
        "a4" to "iso_a4_210x297mm",
        "a5" to "iso_a5_148x210mm",
        "a6" to "iso_a6_105x148mm",
        "letter" to "na_letter_8.5x11in",
        "legal" to "na_legal_8.5x14in",
        "tabloid" to "na_ledger_11x17in",
    )

    private val QUALITY = mapOf("draft" to 3, "normal" to 4, "high" to 5)
    private val FINISHINGS = mapOf("staple" to 4, "punch" to 5, "bind" to 7, "saddle-stitch" to 8)

    fun clampCopies(copies: Int): Int = copies.coerceIn(1, 99)

    /** Returns the cleaned range ("1-3,5") or null for "all pages". Throws on anything unexpected. */
    fun validatePageRange(raw: String?): String? {
        val cleaned = raw?.trim().orEmpty()
        if (cleaned.isEmpty()) return null
        require(PAGE_RANGE.matches(cleaned)) { "Invalid page range: '$raw'" }
        for (part in cleaned.split(',')) {
            if ('-' in part) {
                val (a, b) = part.split('-', limit = 2)
                require(a.toInt() <= b.toInt()) { "Invalid descending page range: '$part'" }
            }
        }
        return cleaned
    }

    private fun parseRanges(range: String): List<Pair<Int, Int>> = range.split(',').map { part ->
        if ('-' in part) part.split('-', limit = 2).let { it[0].toInt() to it[1].toInt() }
        else part.toInt().let { it to it }
    }

    fun mediaFor(paper: String): String =
        MEDIA[paper.trim().lowercase().ifEmpty { "a4" }] ?: throw IllegalArgumentException("Unsupported paper size: '$paper'")

    fun build(job: JobSpec): IppJobOptions {
        val attrs = ArrayList<IppAttribute>()
        val dropped = ArrayList<String>()

        attrs += IppAttribute.integer("copies", clampCopies(job.copies))

        validatePageRange(job.pageRange)?.let {
            attrs += IppAttribute.rangesOfInteger("page-ranges", parseRanges(it))
        }

        attrs += IppAttribute.keyword("print-color-mode", if (job.color) "color" else "monochrome")

        val sides = when {
            !job.duplex -> "one-sided"
            job.duplexEdge == "short" -> "two-sided-short-edge"
            else -> "two-sided-long-edge"
        }
        attrs += IppAttribute.keyword("sides", sides)

        attrs += IppAttribute.keyword("media", mediaFor(job.paper))
        attrs += IppAttribute.enum("orientation-requested", if (job.orientation == "landscape") 4 else 3)

        if (job.numberUp > 1) attrs += IppAttribute.integer("number-up", job.numberUp)

        if (!job.collate) attrs += IppAttribute.keyword("sheet-collate", "uncollated")

        QUALITY[job.quality]?.let { attrs += IppAttribute.enum("print-quality", it) }

        // "fit-to-page" fills the page; everything else shrinks only when needed (matches the CUPS agent).
        attrs += IppAttribute.keyword("print-scaling", if (job.scaling == "fit-to-page") "fit" else "auto-fit")

        val finishingCodes = job.finishings.mapNotNull { FINISHINGS[it] }
        if (finishingCodes.isNotEmpty()) attrs += IppAttribute.enum("finishings", *finishingCodes.toIntArray())

        if (job.mediaType.isNotBlank() && job.mediaType != "plain") dropped += "media-type=${job.mediaType} (not sent)"
        if (job.reverse) dropped += "reverse order (not supported over IPP)"

        return IppJobOptions(attrs, dropped)
    }
}
