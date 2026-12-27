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
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.material3.OutlinedTextField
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

    var transcript by rememberSaveable(
        stateSaver = listSaver<Transcript, String>(save = { it.save() }, restore = { Transcript.restore(it) })
    ) { mutableStateOf(Transcript()) }
    var confirmation by rememberSaveable { mutableStateOf("") }
    val isSending = transcript.sending
    val isRecordingActive = transcript.recording
    var activeRecognizer by remember { mutableStateOf<SpeechRecognizer?>(null) }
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

    fun releaseRecognizer() {
        val previous = activeRecognizer
        activeRecognizer = null
        previous?.destroy()
    }

    fun startRecording() {
        if (!transcript.editable || isSending) return
        releaseRecognizer()
        confirmation = ""
        transcript = transcript.start()
        val speechRecognizer = SpeechRecognizer.createSpeechRecognizer(context)
        activeRecognizer = speechRecognizer
        speechRecognizer.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onError(error: Int) {
                if (activeRecognizer !== speechRecognizer) return
                transcript = transcript.finishPhrase("")
                if (!transcript.recording) return releaseRecognizer()
                if (error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT || error == SpeechRecognizer.ERROR_NO_MATCH) {
                    speechRecognizer.startListening(speechIntent)
                } else {
                    releaseRecognizer()
                    transcript = transcript.copy(recording = false)
                    Toast.makeText(context, "Recognition error: $error", Toast.LENGTH_SHORT).show()
                }
            }
            override fun onResults(results: Bundle?) {
                if (activeRecognizer !== speechRecognizer) return
                val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                transcript = transcript.finishPhrase(matches?.firstOrNull().orEmpty())
                if (transcript.recording) speechRecognizer.startListening(speechIntent)
                else releaseRecognizer()
            }
            override fun onPartialResults(partialResults: Bundle?) {
                if (activeRecognizer !== speechRecognizer) return
                val matches = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                transcript = transcript.partial(matches?.firstOrNull().orEmpty())
            }
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        speechRecognizer.startListening(speechIntent)
    }

    DisposableEffect(Unit) {
        onDispose { releaseRecognizer() }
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
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            if (confirmation.isNotEmpty()) {
                Text(confirmation, modifier = Modifier.padding(bottom = 16.dp))
            }
            if (transcript.pending != null && !isSending) {
                Text(
                    "The previous save may have succeeded. Retry unchanged to reuse its ID. " +
                        "Saving changed text creates a new entry and may duplicate it. Check the spreadsheet first.",
                    modifier = Modifier.padding(bottom = 16.dp)
                )
            }
            OutlinedTextField(
                value = transcript.text,
                onValueChange = { value ->
                    if (transcript.editable) {
                        releaseRecognizer()
                        confirmation = ""
                        transcript = transcript.edit(value)
                    }
                },
                readOnly = !transcript.editable,
                label = { Text("Transcript") },
                isError = transcript.tooLong,
                supportingText = { Text("${transcript.text.length} / ${Transcript.MAX_LENGTH} characters") },
                placeholder = { Text(if (isRecordingActive) "Listening..." else "Tap the mic or type...") },
                modifier = Modifier.fillMaxWidth().padding(bottom = 32.dp).heightIn(max = 180.dp)
            )

            if (isRecordingActive) {
                CircularProgressIndicator(modifier = Modifier.padding(bottom = 16.dp))
            }

            Button(
                onClick = {
                    if (isRecordingActive) {
                        transcript = transcript.stop()
                        activeRecognizer?.stopListening()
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
                    if (!transcript.canLog) return@Button
                    releaseRecognizer()
                    transcript = transcript.prepare()
                    val request = checkNotNull(transcript.pending)
                    sheetsService.logText(request) { success, message ->
                        scope.launch {
                            if (!transcript.sending || transcript.pending != request) return@launch
                            if (success && '\n' in message) {
                                confirmation = "Logged:\n$message"
                            } else {
                                Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
                            }
                            transcript = transcript.resolve(request, success)
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth(),
                enabled = transcript.canLog
            ) {
                if (isSending) {
                    CircularProgressIndicator(modifier = Modifier.size(24.dp))
                } else {
                    Icon(Icons.AutoMirrored.Filled.Send, contentDescription = null)
                }
                Spacer(Modifier.size(8.dp))
                Text(if (transcript.retry && !isSending) "Retry save" else "Save transcript")
            }
        }
    }
}
