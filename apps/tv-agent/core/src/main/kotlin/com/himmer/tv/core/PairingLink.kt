package com.himmer.tv.core

import java.net.URI

/** The result of reading a HIMMER connection link: where to send the token and the one-time token itself. */
data class PairingLink(val origin: String, val token: String)

/**
 * Reads the one-time link a shop copies from the HIMMER dashboard, e.g.
 * `https://himmer.in/agent/connect#<64 hex characters>`.
 *
 * Same strict rules as the Windows/Pi agent (apps/agent/pairing.py): https only, himmer.in only, exact
 * path, no username/password/port/query. This stops a fake link from sending the token to another server.
 */
object PairingLinks {
    private val TRUSTED_HOSTS = setOf("himmer.in", "www.himmer.in")
    private val TOKEN = Regex("[a-f0-9]{64}")

    fun parse(input: String): PairingLink {
        val raw = input.trim()
        require(raw.isNotEmpty()) { "No connection link found. Click 'Get my connection link' on the dashboard and paste it here." }
        require(raw.none { it.isISOControl() || it.isWhitespace() }) { "The link must not contain spaces or line breaks." }
        val uri = try {
            URI(raw)
        } catch (e: Exception) {
            throw IllegalArgumentException("That does not look like a link. Copy it again from your HIMMER dashboard.")
        }
        require(uri.scheme == "https") { "Link must start with https:// - copy it again from your HIMMER dashboard." }
        require(uri.rawUserInfo == null && !(uri.rawAuthority ?: "").contains("@")) {
            "Link must not contain a username or password."
        }
        require(uri.port == -1 && !(uri.rawAuthority ?: "").contains(":")) { "Link must not specify a port number." }
        val host = (uri.host ?: "").lowercase()
        require(host in TRUSTED_HOSTS) { "Link must come from himmer.in - got '${host.ifEmpty { "(no host)" }}'." }
        require(uri.rawPath == "/agent/connect") { "Link path must be /agent/connect." }
        require(uri.rawQuery == null && !raw.substringBefore('#').contains('?')) {
            "Link contains unexpected query parameters."
        }
        val fragment = uri.rawFragment ?: ""
        require(fragment.isNotEmpty()) { "Link is missing the token after the # character. Copy the whole link." }
        require(TOKEN.matches(fragment)) {
            "Token in the link is invalid (${fragment.length} characters, expected 64 of 0-9 a-f). Generate a new link."
        }
        return PairingLink("https://$host", fragment)
    }
}
