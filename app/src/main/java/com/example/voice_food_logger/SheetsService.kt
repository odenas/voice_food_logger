package com.example.voice_food_logger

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
import java.time.LocalDateTime
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.util.UUID

private val json = Json { ignoreUnknownKeys = true }

@Serializable
private data class LoggedEvent(val category: String, val details: String, val timestamp: String)

@Serializable
private data class LogResponse(val success: Boolean, val logId: String, val message: String, val events: List<LoggedEvent>)

@Serializable
data class LogRequest(val rawText: String, val logId: String, val loggedAt: String, val timeZone: String, val schemaVersion: Int) {
    companion object {
        fun create(text: String, now: ZonedDateTime = ZonedDateTime.now()) = LogRequest(
            text, UUID.randomUUID().toString(), now.withNano(0).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME), now.zone.id, 2
        )
    }

    fun encode() = json.encodeToString(this)

    fun result(body: String): Pair<Boolean, String> {
        val unconfirmed = false to "Save not confirmed. Check the spreadsheet before retrying."
        val response = try {
            json.decodeFromString<LogResponse>(body)
        } catch (_: IllegalArgumentException) {
            return unconfirmed
        }
        if (response.logId != logId || response.message.isBlank()) return unconfirmed
        if (!response.success) return false to response.message
        val event = response.events.singleOrNull() ?: return unconfirmed
        if (event.category.isBlank() || event.details.isBlank()) return unconfirmed
        try {
            LocalDateTime.parse(event.timestamp.replace(' ', 'T'))
        } catch (_: DateTimeParseException) {
            return unconfirmed
        }
        return true to response.message
    }
}

class SheetsService(private val webhookUrl: String) {
    private val client = OkHttpClient()

    // REPLACE THIS with your updated Google Apps Script Web App URL after redeploying
    fun logText(submission: LogRequest, onResult: (Boolean, String) -> Unit) {
        if (webhookUrl.isBlank()) {
            onResult(false, "Set SHEETS_WEBHOOK_URL in webhook.properties and rebuild.")
            return
        }
        val body = submission.encode().toRequestBody("application/json; charset=utf-8".toMediaType())
        val request = Request.Builder()
            .url(webhookUrl)
            .addHeader("User-Agent", "Mozilla/5.0 (Android; Mobile)")
            .post(body)
            .build()

        client.newCall(request).enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                onResult(false, "Network error. Please retry.")
            }

            override fun onResponse(call: Call, response: Response) {
                val (success, message) = try {
                    response.use {
                        if (it.isSuccessful) submission.result(it.body?.string().orEmpty())
                        else false to "Server error: ${it.code}"
                    }
                } catch (_: IOException) {
                    false to "Response interrupted. Please retry."
                }
                onResult(success, message)
            }
        })
    }
}
