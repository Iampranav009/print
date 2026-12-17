package com.himmer.tv

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Starts the print node after the TV box boots, if the shop is already paired. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED && Prefs(context).paired) {
            context.startForegroundService(Intent(context, AgentService::class.java))
        }
    }
}
