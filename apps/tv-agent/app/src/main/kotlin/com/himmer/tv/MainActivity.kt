package com.himmer.tv

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import com.himmer.tv.core.IppClient
import com.himmer.tv.core.PairingLinks
import com.himmer.tv.core.PrinterEndpoints

/**
 * Status screen only. Pair with a link (typed, pasted, or sent by adb):
 *   adb shell am start -n com.himmer.tv/.MainActivity --es link "<link>" --es printer "<ip>"
 */
class MainActivity : Activity() {
    private val ui = Handler(Looper.getMainLooper())
    private lateinit var prefs: Prefs
    private lateinit var shop: TextView
    private lateinit var printer: TextView
    private lateinit var lastJob: TextView
    private lateinit var log: TextView
    private lateinit var pairBox: View
    private lateinit var disconnect: Button
    private lateinit var linkEdit: EditText
    private lateinit var printerEdit: EditText

    private val refresh = object : Runnable {
        override fun run() {
            render()
            ui.postDelayed(this, 1_000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        prefs = Prefs(this)
        shop = findViewById(R.id.shop)
        printer = findViewById(R.id.printer)
        lastJob = findViewById(R.id.lastJob)
        log = findViewById(R.id.log)
        pairBox = findViewById(R.id.pairBox)
        disconnect = findViewById(R.id.disconnect)
        linkEdit = findViewById(R.id.link)
        printerEdit = findViewById(R.id.printerAddr)
        printerEdit.setText(prefs.printer ?: "")

        findViewById<Button>(R.id.connect).setOnClickListener { connect(linkEdit.text.toString()) }
        findViewById<Button>(R.id.savePrinter).setOnClickListener { savePrinter(printerEdit.text.toString()) }
        disconnect.setOnClickListener {
            prefs.token = null
            prefs.shopName = null
            AgentState.log("Disconnected from the shop.")
        }
        handleIntent(intent)
        if (prefs.paired) startForegroundService(Intent(this, AgentService::class.java))
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onResume() { super.onResume(); ui.post(refresh) }
    override fun onPause() { super.onPause(); ui.removeCallbacks(refresh) }

    private fun handleIntent(i: Intent?) {
        i?.getStringExtra("printer")?.let { savePrinter(it); printerEdit.setText(it) }
        i?.getStringExtra("link")?.let { if (!prefs.paired) connect(it) }
    }

    private fun connect(rawLink: String) {
        val link = try { PairingLinks.parse(rawLink) } catch (e: IllegalArgumentException) {
            AgentState.log(e.message ?: "Invalid link"); render(); return
        }
        AgentState.log("Connecting...")
        Thread {
            try {
                val result = HimmerApi.pair(link.origin, link.token, versionName())
                prefs.origin = link.origin
                prefs.token = result.agentToken
                prefs.shopName = result.shopName
                AgentState.needsRepair = false
                AgentState.log("Connected to ${result.shopName}")
                ui.post { linkEdit.setText(""); startForegroundService(Intent(this, AgentService::class.java)) }
            } catch (e: ApiError) {
                AgentState.log("Could not connect: ${e.message}")
            } catch (e: Exception) {
                AgentState.log("Could not connect (${e.javaClass.simpleName})")
            }
        }.start()
    }

    private fun savePrinter(raw: String) {
        try { PrinterEndpoints.parse(raw) } catch (e: IllegalArgumentException) {
            AgentState.log(e.message ?: "Invalid printer address"); render(); return
        }
        prefs.printer = raw.trim()
        AgentState.log("Checking printer...")
        Thread {
            try {
                val info = IppClient(raw).getPrinterInfo()
                AgentState.log(
                    "Printer found: ${info.name ?: info.makeAndModel ?: "IPP printer"}" +
                        if (info.acceptsPdf) "" else " - WARNING: it does not list PDF support"
                )
            } catch (e: Exception) {
                AgentState.log(e.message ?: "Cannot reach the printer")
            }
        }.start()
    }

    private fun versionName() = packageManager.getPackageInfo(packageName, 0).versionName ?: "1.0.0"

    private fun render() {
        val paired = prefs.paired
        shop.text = when {
            paired -> "Shop: ${prefs.shopName ?: "connected"}"
            AgentState.needsRepair -> "Disconnected - paste a new connection link"
            else -> "Not connected - paste your connection link"
        }
        printer.text = "Printer: ${prefs.printerName ?: prefs.printer ?: "not set"}  (${AgentState.printerStatus})"
        lastJob.text = "Last job: ${AgentState.lastJob}"
        pairBox.visibility = if (paired) View.GONE else View.VISIBLE
        disconnect.visibility = if (paired) View.VISIBLE else View.GONE
        log.text = AgentState.logText()
    }
}
