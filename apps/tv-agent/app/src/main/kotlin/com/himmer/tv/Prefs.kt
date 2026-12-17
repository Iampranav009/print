package com.himmer.tv

import android.content.Context
import java.text.SimpleDateFormat
import java.util.ArrayDeque
import java.util.Date
import java.util.Locale

/** App-private storage (allowBackup is off, so the token never leaves the box). */
class Prefs(context: Context) {
    private val sp = context.applicationContext.getSharedPreferences("himmer", Context.MODE_PRIVATE)

    private fun str(key: String): String? = sp.getString(key, null)
    private fun put(key: String, value: String?) = sp.edit().apply { if (value == null) remove(key) else putString(key, value) }.apply()

    var origin: String? get() = str("origin"); set(v) = put("origin", v)
    var token: String? get() = str("token"); set(v) = put("token", v)
    var shopName: String? get() = str("shopName"); set(v) = put("shopName", v)
    var printer: String? get() = str("printer"); set(v) = put("printer", v)
    var printerName: String? get() = str("printerName"); set(v) = put("printerName", v)

    /** A finished job whose status the server has not acknowledged yet: {"id","status","reason"}. */
    var pending: String? get() = str("pending"); set(v) = put("pending", v)

    /** The job we are printing right now: {"id","printerJobId"}; lets a restart finish or fail it. */
    var inflight: String? get() = str("inflight"); set(v) = put("inflight", v)

    val paired: Boolean get() = !token.isNullOrEmpty() && !origin.isNullOrEmpty()
}

/** What the status screen shows. Never put tokens or signed URLs in here. */
object AgentState {
    @Volatile var printerStatus = "not set"
    @Volatile var lastJob = "No jobs yet"
    @Volatile var needsRepair = false

    private val lines = ArrayDeque<String>()
    private val clock = SimpleDateFormat("HH:mm:ss", Locale.US)

    @Synchronized
    fun log(message: String) {
        lines.addLast("${clock.format(Date())}  $message")
        while (lines.size > 40) lines.removeFirst()
    }

    @Synchronized
    fun logText(): String = lines.reversed().joinToString("\n")
}
