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

    @Test fun captureRequiresMatchingStoredReceiptWithoutEvents() {
        assertEquals(listOf("captureOnly"), request.capabilities)
        val receipt = """{"success":true,"logId":"${request.logId}","status":"stored","message":"Transcript saved.","events":[]}"""
        assertEquals(true to "Transcript saved.", request.result(receipt))
        assertEquals(true to "Stored", request.result(receipt.replace("Transcript saved.", "Stored")))
        assertFalse(request.copy(capabilities = listOf("multiEvent")).result(receipt).first)
        for (bad in listOf(receipt.replace(request.logId, "wrong"), receipt.replace("stored", "processing"),
            receipt.replace("true", "false"), receipt.replace("true", "\"true\""),
            receipt.replace("Transcript saved.", " "), receipt.substringBefore(",\"events\"") + "}",
            receipt.replace("[]", "[" + success.substringAfter("[").substringBefore("]") + "]"))) {
            assertFalse(request.result(bad).first)
        }
    }

    @Test fun onlyOldPendingMultiEventRequestsAcceptValidatedEvents() {
        val pending = request.copy(capabilities = listOf("multiEvent"))
        val first = """{"eventId":"${request.logId}:e1","occasionId":"${request.logId}:o1","category":"food","details":"Dinner","date":"2026-01-01","time":null,"precision":"date_only"}"""
        val second = """{"eventId":"${request.logId}:e2","occasionId":"${request.logId}:o2","category":"supplement","details":"Creatine","date":"2026-01-02","time":"00:10:00","precision":"minute"}"""
        val response = """{"success":true,"logId":"${request.logId}","message":"Dinner and creatine","events":[$first,$second]}"""
        assertFalse(request.result(response).first)
        assertEquals(true to "Dinner and creatine", pending.result(response))
        for (bad in listOf(second.replace("00:10:00", "24:00:00"), second.replace("e2\"", "e1\""),
            second.replace("2026-01-02", "2026-02-30"), second.replace("\"00:10:00\"", "null"), second.replace(request.logId, "other"))) {
            assertFalse(pending.result(response.replace(second, bad)).first)
        }
    }

    @Test fun showsBackendFailureMessage() {
        val body = """{"success":false,"logId":"${request.logId}","message":"Could not parse entry.","events":[],"status":"parse_failed"}"""
        assertEquals(false to "Could not parse entry.", request.result(body))
    }
}
