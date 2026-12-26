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
    fun silenceCannotBeLoggedButDelayedSpeechCan() {
        val stopped = Transcript(recording = true).stop()
        assertFalse(stopped.canLog)
        assertTrue(stopped.finishPhrase("coffee").canLog)
        assertEquals("", Transcript().finishPhrase("stale result").text)
    }
}
