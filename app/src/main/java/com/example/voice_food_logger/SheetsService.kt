package com.example.voice_food_logger

import android.util.Log
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException

@Serializable
data class LogRequest(val rawText: String)

class SheetsService(private val webhookUrl: String) {
    private val client = OkHttpClient.Builder()
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private val json = Json { ignoreUnknownKeys = true }

    // REPLACE THIS with your updated Google Apps Script Web App URL after redeploying
    fun logText(
        rawText: String,
        onResult: (Boolean, String) -> Unit
    ) {
        if (webhookUrl.isBlank()) {
            onResult(false, "Set SHEETS_WEBHOOK_URL in webhook.properties and rebuild.")
            return
        }

        val requestBody = json.encodeToString(LogRequest(rawText))
        val body = requestBody.toRequestBody("application/json; charset=utf-8".toMediaType())

        val request = Request.Builder()
            .url(webhookUrl)
            .addHeader("User-Agent", "Mozilla/5.0 (Android; Mobile)")
            .post(body)
            .build()

        client.newCall(request).enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                Log.e("SheetsService", "Connection failed", e)
                onResult(false, "Network error: ${e.message}")
            }

            override fun onResponse(call: Call, response: Response) {
                val responseText = response.body?.string() ?: ""
                Log.d("SheetsService", "Response Code: ${response.code}")
                Log.d("SheetsService", "Response Body: $responseText")

                if (response.isSuccessful) {
                    onResult(true, responseText)
                } else {
                    onResult(false, "Server error: ${response.code}")
                }
            }
        })
    }
}
