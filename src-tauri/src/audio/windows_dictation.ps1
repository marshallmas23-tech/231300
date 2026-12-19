$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$audio = [System.IO.MemoryStream]::new()
$recognizer = [System.Speech.Recognition.SpeechRecognitionEngine]::new()
try {
    [Console]::OpenStandardInput().CopyTo($audio)
    $audio.Position = 0
    $recognizer.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
    $phrases = [System.Speech.Recognition.Choices]::new([string[]]@(
        'show me the chart', 'analyze the chart', 'draw support and resistance',
        'show me the trend', 'what is happening on this chart'
    ))
    $grammar = [System.Speech.Recognition.Grammar]::new($phrases.ToGrammarBuilder())
    $recognizer.LoadGrammar($grammar)
    $recognizer.SetInputToWaveStream($audio)
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    while ($null -ne ($phrase = $recognizer.Recognize())) {
        [Console]::WriteLine($phrase.Text)
        if ($recognizer.AudioState -eq 'Stopped') { break }
    }
} finally {
    $recognizer.Dispose()
    $audio.Dispose()
}
