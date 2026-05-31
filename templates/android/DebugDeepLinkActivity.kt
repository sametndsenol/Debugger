package com.company.app.analytics

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.widget.Toast

/**
 * Debug-only Activity that intercepts `analytics-test://debug?proxyHost=...&proxyPort=...`
 * and writes the proxy host/port into your debug analytics test settings.
 *
 * Place this Activity in your debug source set (app/src/debug/java/...) so it
 * NEVER ships in release.
 *
 * AndroidManifest snippet (app/src/debug/AndroidManifest.xml):
 *
 *   <activity android:name=".analytics.AnalyticsTestDebugActivity"
 *             android:exported="true"
 *             android:theme="@android:style/Theme.Translucent.NoTitleBar">
 *       <intent-filter>
 *           <action android:name="android.intent.action.VIEW" />
 *           <category android:name="android.intent.category.DEFAULT" />
 *           <category android:name="android.intent.category.BROWSABLE" />
 *           <data android:scheme="analytics-test" android:host="debug" />
 *       </intent-filter>
 *   </activity>
 */
class AnalyticsTestDebugActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val data: Uri? = intent?.data
        val host = data?.getQueryParameter("proxyHost").orEmpty()
        val port = data?.getQueryParameter("proxyPort")?.toIntOrNull() ?: 0
        Log.i(TAG, "analytics-test deep link: host=$host port=$port")

        // Persist for your DebugSettings layer to consume on next app launch.
        getSharedPreferences("analytics_test_debug", MODE_PRIVATE).edit()
            .putString("proxy_host", host)
            .putInt("proxy_port", port)
            .putBoolean("debug_mode_enabled", true)
            .apply()

        Toast.makeText(
            this,
            "analytics-test debug mode enabled\n$host:$port",
            Toast.LENGTH_LONG
        ).show()

        // Hand off to your real main Activity.
        val launch = packageManager.getLaunchIntentForPackage(packageName)
        if (launch != null) {
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            startActivity(launch)
        }
        finish()
    }

    companion object { private const val TAG = "ANALYTICS_TEST" }
}
