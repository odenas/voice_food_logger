package com.example.voice_food_logger

import com.google.ai.client.generativeai.GenerativeModel
import com.google.ai.client.generativeai.type.content
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class ParsedFoodLog(
    val food: String,
    val time: String? = null
)

class FoodParser {
    // The user will need to provide their own Gemini API Key
    private val apiKey = "YOUR_GEMINI_API_KEY_HERE"
    
    private val generativeModel = GenerativeModel(
        modelName = "gemini-1.5-flash",
        apiKey = apiKey
    )

    private val json = Json { ignoreUnknownKeys = true }

    suspend fun parse(text: String): ParsedFoodLog {
        val prompt = """
            Extract the food item and the time mentioned in the following text. 
            If no specific time is mentioned, return null for time.
            Return the result as a JSON object with keys "food" and "time".
            Text: "$text"
        """.trimIndent()

        return try {
            val response = generativeModel.generateContent(
                content {
                    text(prompt)
                }
            )
            val jsonText = response.text?.trim()?.removePrefix("```json")?.removeSuffix("```")?.trim()
            if (jsonText != null) {
                json.decodeFromString<ParsedFoodLog>(jsonText)
            } else {
                ParsedFoodLog(food = text)
            }
        } catch (e: Exception) {
            ParsedFoodLog(food = text)
        }
    }
}
