package com.example.voice_food_logger

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.util.UUID
import java.util.concurrent.TimeUnit

private val json = Json { ignoreUnknownKeys = true }

@Serializable
private data class LoggedEvent(
    val category: String,
    val details: String,
    val timestamp: String? = null,
    val eventId: String? = null,
    val occasionId: String? = null,
    val date: String? = null,
    val time: String? = null,
    val precision: String? = null
)

@Serializable
private data class LogResponse(
    val success: JsonPrimitive,
    val logId: String,
    val message: String,
    val events: List<LoggedEvent>,
    val status: String? = null
)

@Serializable
data class LogRequest(
    val rawText: String,
    val logId: String,
    val loggedAt: String,
    val timeZone: String,
    val schemaVersion: Int,
    val capabilities: List<String> = emptyList()
) {
    companion object {
        fun create(text: String, now: ZonedDateTime = ZonedDateTime.now()) = LogRequest(
            text, UUID.randomUUID().toString(), now.withNano(0).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME), now.zone.id, 2, listOf("captureOnly")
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
        if (response.success == JsonPrimitive(false)) return false to response.message
        if (response.success != JsonPrimitive(true)) return unconfirmed
        if (response.status == "stored") {
            if ("captureOnly" !in capabilities || response.events.isNotEmpty()) return unconfirmed
            return true to response.message
        }
        if (response.status != null || response.events.isEmpty()) return unconfirmed
        try {
            response.events.forEachIndexed { index, event ->
                if (event.category.isBlank() || event.details.isBlank()) return unconfirmed
                if (event.timestamp != null && event.eventId == null && response.events.size == 1) {
                    LocalDateTime.parse(event.timestamp.replace(' ', 'T'))
                    return@forEachIndexed
                }
                if ("multiEvent" !in capabilities || event.eventId != "$logId:e${index + 1}") return unconfirmed
                val occasion = event.occasionId?.substringAfter("$logId:o", "")?.toIntOrNull() ?: return unconfirmed
                if (event.occasionId != "$logId:o$occasion" || occasion !in 1..(index + 1)) return unconfirmed
                LocalDate.parse(event.date ?: return unconfirmed)
                when (event.precision) {
                    "date_only", "part_of_day", "unknown" -> if (event.time != null) return unconfirmed
                    "hour", "minute", "second", "approximate" -> LocalTime.parse(event.time ?: return unconfirmed)
                    else -> return unconfirmed
                }
            }
        } catch (_: DateTimeParseException) {
            return unconfirmed
        }
        return true to response.message
    }
}

class SheetsService(private val webhookUrl: String) {
    private val client = OkHttpClient.Builder()
        .readTimeout(60, TimeUnit.SECONDS)
        .callTimeout(75, TimeUnit.SECONDS)
        .build()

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
