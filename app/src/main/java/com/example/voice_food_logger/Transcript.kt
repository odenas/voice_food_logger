package com.example.voice_food_logger

internal data class Transcript(
    val recording: Boolean = false,
    private val completed: String = "",
    private val live: String = "",
    private val awaitingFinal: Boolean = false
) {
    val text = "$completed $live".trim()
    val canLog = !recording && text.isNotBlank()

    fun partial(words: String) = if (recording && words.isNotBlank()) copy(live = words.trim()) else this

    fun stop() = copy(recording = false, awaitingFinal = true)

    fun finishPhrase(words: String): Transcript {
        if (!recording && !awaitingFinal) return this
        val phrase = words.trim().ifEmpty { live }
        return Transcript(recording, completed = "$completed $phrase".trim())
    }
}
