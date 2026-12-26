package com.example.voice_food_logger

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import kotlinx.serialization.json.Json
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.example.voice_food_logger.ui.theme.Voice_food_loggerTheme
import kotlinx.coroutines.launch
import java.util.Locale

// REPLACE THIS with your actual Google Spreadsheet URL
const val SPREADSHEET_URL = "https://docs.google.com/spreadsheets/d/YOUR_SPREADSHEET_ID_HERE"

class MainActivity : ComponentActivity() {
    private val sheetsService by lazy { SheetsService(getString(R.string.sheets_webhook_url)) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            Voice_food_loggerTheme {
                VoiceLoggerScreen(sheetsService)
            }
        }
    }
}

@Composable
fun VoiceLoggerScreen(sheetsService: SheetsService) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var pending by rememberSaveable { mutableStateOf<String?>(null) }
    var transcript by remember {
        val text = pending?.let { Json.decodeFromString<LogRequest>(it).rawText }.orEmpty()
        mutableStateOf(Transcript(completed = text))
    }
    var confirmation by rememberSaveable { mutableStateOf("") }
    var isSending by remember { mutableStateOf(false) }
    val isRecordingActive = transcript.recording
    val fullDisplay = transcript.text.ifEmpty {
        if (isRecordingActive) "Listening..." else "Tap the mic and speak..."
    }

    val speechRecognizer = remember { SpeechRecognizer.createSpeechRecognizer(context) }
    val speechIntent = remember {
        Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault())
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra("android.speech.extra.DICTATION_MODE", true)
            // Added specific timeouts to help with "manual" control
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 10000)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 10000)
        }
    }

    val recognitionListener = remember {
        object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onError(error: Int) {
                transcript = transcript.finishPhrase("")
                if (!transcript.recording) return
                if (error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT || error == SpeechRecognizer.ERROR_NO_MATCH) {
                    speechRecognizer.startListening(speechIntent)
                } else {
                    transcript = transcript.copy(recording = false)
                    Toast.makeText(context, "Recognition error: $error", Toast.LENGTH_SHORT).show()
                }
            }
            override fun onResults(results: Bundle?) {
                val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                transcript = transcript.finishPhrase(matches?.firstOrNull().orEmpty())
                if (transcript.recording) {
                    speechRecognizer.startListening(speechIntent)
                }
            }
            override fun onPartialResults(partialResults: Bundle?) {
                val matches = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                transcript = transcript.partial(matches?.firstOrNull().orEmpty())
            }
            override fun onEvent(eventType: Int, params: Bundle?) {}
        }
    }

    DisposableEffect(Unit) {
        speechRecognizer.setRecognitionListener(recognitionListener)
        onDispose {
            speechRecognizer.destroy()
        }
    }

    fun startRecording() {
        confirmation = ""
        pending = null
        transcript = Transcript(recording = true)
        speechRecognizer.startListening(speechIntent)
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { isGranted ->
        if (isGranted) startRecording()
    }

    Scaffold(modifier = Modifier.fillMaxSize()) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Text(
                text = confirmation.ifEmpty { fullDisplay },
                style = if (confirmation.isEmpty()) MaterialTheme.typography.headlineSmall else MaterialTheme.typography.bodyLarge,
                modifier = Modifier.padding(bottom = 32.dp).heightIn(max = 180.dp).verticalScroll(rememberScrollState())
            )

            if (isRecordingActive) {
                CircularProgressIndicator(modifier = Modifier.padding(bottom = 16.dp))
            }

            Button(
                onClick = {
                    if (isRecordingActive) {
                        transcript = transcript.stop()
                        speechRecognizer.stopListening()
                    } else {
                        val permissionCheck = ContextCompat.checkSelfPermission(
                            context,
                            Manifest.permission.RECORD_AUDIO
                        )
                        if (permissionCheck == PackageManager.PERMISSION_GRANTED) {
                            startRecording()
                        } else {
                            permissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                        }
                    }
                },
                modifier = Modifier.size(100.dp),
                enabled = !isSending,
                colors = if (isRecordingActive) ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error) else ButtonDefaults.buttonColors()
            ) {
                Icon(
                    imageVector = if (isRecordingActive) Icons.Default.Stop else Icons.Default.Mic,
                    contentDescription = if (isRecordingActive) "Stop" else "Start",
                    modifier = Modifier.size(48.dp)
                )
            }

            Spacer(modifier = Modifier.height(48.dp))

            Button(
                onClick = {
                    isSending = true
                    transcript = transcript.finishPhrase("")
                    val request = pending?.let { Json.decodeFromString<LogRequest>(it) }
                        ?: LogRequest.create(transcript.text).also { pending = it.encode() }
                    sheetsService.logText(request) { success, message ->
                        scope.launch {
                            isSending = false
                            if (success && '\n' in message) {
                                confirmation = "Logged:\n$message"
                            } else {
                                Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
                            }
                            if (success) {
                                pending = null
                                transcript = Transcript()
                            }
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth(),
                enabled = transcript.canLog && !isSending
            ) {
                if (isSending) {
                    CircularProgressIndicator(modifier = Modifier.size(24.dp))
                } else {
                    Icon(Icons.AutoMirrored.Filled.Send, contentDescription = null)
                }
                Spacer(Modifier.size(8.dp))
                Text("Log to Spreadsheet")
            }
        }
    }
}
