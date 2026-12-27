package com.example.voice_food_logger

import kotlinx.serialization.json.Json

internal data class Transcript(
    val recording: Boolean = false,
    private val completed: String = "",
    private val live: String = "",
    private val awaitingFinal: Boolean = false,
    val pending: LogRequest? = null,
    val sending: Boolean = false
) {
    private fun append(phrase: String) = when {
        phrase.isEmpty() -> completed
        completed.isEmpty() || completed.last().isWhitespace() -> completed + phrase
        else -> "$completed $phrase"
    }

    val text = append(live)
    val editable = !recording && !sending
    val tooLong = text.length > MAX_LENGTH
    val canLog = editable && !tooLong && text.isNotBlank()
    val retry = pending?.rawText == text

    fun edit(value: String) = if (editable) Transcript(completed = value, pending = pending) else this

    fun start() = if (editable) Transcript(recording = true, completed = text, pending = pending) else this

    fun partial(words: String) = if (recording && words.isNotBlank()) copy(live = words.trim()) else this

    fun stop() = if (recording) copy(recording = false, awaitingFinal = true) else this

    fun finishPhrase(words: String): Transcript {
        if (!recording && !awaitingFinal) return this
        val phrase = words.trim().ifEmpty { live }
        return Transcript(recording, completed = append(phrase), pending = pending)
    }

    fun prepare(): Transcript {
        check(canLog)
        val request = pending?.takeIf { retry } ?: LogRequest.create(text)
        return Transcript(completed = text, pending = request, sending = true)
    }

    fun resolve(request: LogRequest, success: Boolean): Transcript {
        if (!sending || request != pending) return this
        return if (success) Transcript() else copy(sending = false)
    }

    fun save() = listOf(text, pending?.encode().orEmpty())

    companion object {
        const val MAX_LENGTH = 8000

        fun restore(saved: List<String>): Transcript {
            val pending = saved[1].takeIf { it.isNotEmpty() }?.let { Json.decodeFromString<LogRequest>(it) }
            return Transcript(completed = saved[0], pending = pending)
        }
    }
}
