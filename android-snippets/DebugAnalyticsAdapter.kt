package com.company.app.analytics

import android.util.Log
import org.json.JSONObject

/**
 * Debug-only analytics adapter. Logs every event as JSON behind the
 * ANALYTICS_TEST logcat tag. The analytics-test CLI tails this tag so
 * tests still pass when MITM cannot decrypt the production SDK payload.
 *
 * Wire this up alongside (not instead of) your Firebase/Adjust adapter
 * in your debug build. Production builds must not include it.
 */
class DebugAnalyticsAdapter : AnalyticsAdapter {
    override fun track(event: AnalyticsEvent) {
        val payload = JSONObject().apply {
            put("vendor", event.vendor)
            put("event", event.name)
            put("params", JSONObject(event.params as Map<*, *>))
            put("timestamp", System.currentTimeMillis())
        }
        Log.d(TAG, payload.toString())
    }

    companion object {
        private const val TAG = "ANALYTICS_TEST"
    }
}

interface AnalyticsAdapter {
    fun track(event: AnalyticsEvent)
}

data class AnalyticsEvent(
    val vendor: String,
    val name: String,
    val params: Map<String, Any?>
)
