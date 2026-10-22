# User audio fixtures

Place the three real microphone recordings here when available:

1. `01-new-flow.*`
2. `02-insert-step.*`
3. `03-failed-profile-loop.*`

Do not use text-to-speech as a substitute. Real-user audio validation is pending until these files are supplied. Convert browser recordings to 16 kHz mono WAV with:

```bash
ffmpeg -i input.webm -ar 16000 -ac 1 output.wav
```

