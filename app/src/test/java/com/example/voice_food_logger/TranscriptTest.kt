package com.example.voice_food_logger

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TranscriptTest {
    @Test
    fun stoppingMakesLiveWordsImmediatelyLoggable() {
        val live = Transcript(recording = true).partial("two eggs")
        assertEquals("two eggs", live.text)
        assertFalse(live.canLog)
        val stopped = live.stop()
        assertTrue(stopped.canLog)
        assertEquals("two eggs", stopped.text)
        assertEquals(stopped, stopped.partial(""))
    }

    @Test
    fun lateFinalReplacesOnlyTheLastPartialPhrase() {
        val stopped = Transcript(recording = true).finishPhrase("two eggs").partial("and tea").stop()
        assertEquals("two eggs and tea", stopped.text)
        assertEquals("two eggs and tea please", stopped.finishPhrase("and tea please").text)
        assertEquals(stopped.text, stopped.finishPhrase("").text)
    }

    @Test
    fun editingFreezesRecognitionAndRestoresDraft() {
        val live = Transcript().start().partial("coffee")
        assertEquals(live, live.edit("ignored"))
        val restored = Transcript.restore(live.save())
        assertEquals("coffee", restored.text)
        assertTrue(restored.canLog)
        val edited = live.stop().edit("coffee with milk ")
        assertEquals("coffee with milk ", edited.text)
        assertEquals(edited, edited.partial("late").finishPhrase("stale"))
        assertEquals(edited, Transcript.restore(edited.save()))
        assertEquals("coffee with milk and tea", edited.start().partial("and tea").text)
        assertFalse(edited.edit("  ").canLog)
    }

    @Test
    fun retryAfterRotationKeepsExactRequestUntilMatchingReceipt() {
        val submitted = Transcript().start().partial("tea").stop().edit("green tea").prepare()
        val request = requireNotNull(submitted.pending)
        assertEquals("green tea", request.rawText)
        assertEquals(submitted, submitted.finishPhrase("late").edit("changed").start())
        val failed = submitted.resolve(request, request.result("{}").first)
        val retry = Transcript.restore(failed.save()).prepare()
        assertEquals(submitted, retry)
        assertEquals(retry, retry.resolve(LogRequest.create("green tea"), true))
        val receipt = """{"success":true,"logId":"${request.logId}","status":"stored","message":"Transcript saved.","events":[]}"""
        assertEquals(Transcript(), retry.resolve(request, request.result(receipt).first))
    }

    @Test
    fun failedSaveAllowsEditingAndDictationButOnlyUnchangedTextReusesId() {
        val sending = Transcript().edit("tea").prepare()
        val original = requireNotNull(sending.pending)
        assertFalse(sending.canLog)
        assertFalse(sending.editable)
        val failed = sending.resolve(original, false)
        assertTrue(failed.editable)
        assertTrue(failed.retry)
        assertEquals(failed, Transcript.restore(sending.save()))
        assertEquals(original, failed.start().stop().finishPhrase("").prepare().pending)
        val edited = Transcript.restore(failed.edit("coffee").save())
        assertFalse(edited.retry)
        assertEquals(original, edited.edit("tea").prepare().pending)
        val dictated = failed.start().partial("and milk").stop().finishPhrase("and milk")
        assertEquals("tea and milk", dictated.text)
        for (draft in listOf(edited, dictated)) {
            val next = draft.prepare()
            assertFalse(original.logId == next.pending?.logId)
            assertEquals(draft.text, next.pending?.rawText)
            assertEquals(next, next.resolve(original, true))
        }
    }

    @Test
    fun characterLimitBlocksSaveWithoutTruncatingDraft() {
        val limit = "a".repeat(8000)
        val draft = Transcript().edit(limit)
        assertTrue(draft.canLog)
        val long = draft.start().partial("b").stop()
        assertTrue(long.tooLong)
        assertFalse(long.canLog)
        assertEquals("$limit b", long.text)
        assertTrue(long.edit(limit).canLog)
    }

    @Test
    fun silenceCannotBeLoggedButDelayedSpeechCan() {
        val stopped = Transcript(recording = true).stop()
        assertFalse(stopped.canLog)
        assertTrue(stopped.finishPhrase("coffee").canLog)
        assertEquals("", Transcript().finishPhrase("stale result").text)
    }
}
