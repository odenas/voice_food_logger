package com.example.voice_food_logger

import java.time.ZonedDateTime
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class SubmissionTest {
    private val now = ZonedDateTime.parse("2026-01-02T00:15:00-08:00[America/Los_Angeles]")
    private val request = LogRequest.create("apple an hour ago", now)
    private val success = """{"success":true,"logId":"${request.logId}","message":"Logged as food at 23:15:00","events":[{"category":"food","details":"apple","timestamp":"2026-01-01 23:15:00"}]}"""

    @Test fun preservesOriginalTimeAndIdOnRetry() {
        assertEquals("2026-01-02T00:15:00-08:00", request.loggedAt)
        assertEquals("America/Los_Angeles", request.timeZone)
        assertEquals(2, request.schemaVersion)
        assertEquals(request, Json.decodeFromString<LogRequest>(request.encode()))
        assertNotEquals(request.logId, LogRequest.create(request.rawText, now).logId)
    }

    @Test fun onlyMatchingConfirmedEventsClearText() {
        assertEquals(true to "Logged as food at 23:15:00", request.result(success))
        for (body in listOf("Error: failed", "Logged as food", "<html>", "{}", success.replace(request.logId, "wrong"),
            success.replace("true", "false"), success.replace("23:15:00", "25:15:00"), success.substringBefore("[{") + "[]}")) {
            assertFalse(request.result(body).first)
        }
    }

    @Test fun showsBackendFailureMessage() {
        val body = """{"success":false,"logId":"${request.logId}","message":"Could not parse entry.","events":[],"status":"parse_failed"}"""
        assertEquals(false to "Could not parse entry.", request.result(body))
    }
}
