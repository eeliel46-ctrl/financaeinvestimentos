export class AudioRecorder {
    private mediaRecorder: MediaRecorder | null = null;
    private audioChunks: Blob[] = [];
    private stream: MediaStream | null = null;

    // ✅ EDGE CASE FIX: Prefer 'audio/webm' but fall back to the first
    // browser-supported mimeType so Safari / Firefox don't silently fail.
    private static getSupportedMimeType(): string {
        const candidates = [
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/ogg;codecs=opus',
            'audio/ogg',
            'audio/mp4',
        ];
        return candidates.find(t => MediaRecorder.isTypeSupported(t)) ?? '';
    }

    async start(): Promise<void> {
        try {
            this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });

            const mimeType = AudioRecorder.getSupportedMimeType();
            this.mediaRecorder = new MediaRecorder(
                this.stream,
                mimeType ? { mimeType } : undefined
            );

            this.audioChunks = [];

            this.mediaRecorder.ondataavailable = (event) => {
                if (event.data.size > 0) {
                    this.audioChunks.push(event.data);
                }
            };

            this.mediaRecorder.start();
        } catch (error) {
            console.error('Error starting audio recording:', error);
            throw new Error('Falha ao acessar o microfone. Verifique se a permissão foi concedida.');
        }
    }

    async stop(): Promise<Blob> {
        return new Promise((resolve, reject) => {
            if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive') {
                reject(new Error('Gravação não está em andamento'));
                return;
            }

            this.mediaRecorder.onstop = () => {
                const mimeType = this.mediaRecorder?.mimeType || 'audio/webm';
                const audioBlob = new Blob(this.audioChunks, { type: mimeType });

                if (this.stream) {
                    this.stream.getTracks().forEach(track => track.stop());
                }

                // ✅ EDGE CASE FIX: Warn if the recorded blob is suspiciously small
                // (< 1 KB) which typically means no audio was captured.
                if (audioBlob.size < 1024) {
                    console.warn('AudioRecorder: recorded blob is very small, audio may be empty.');
                }

                resolve(audioBlob);
            };

            this.mediaRecorder.stop();
        });
    }

    isRecording(): boolean {
        return this.mediaRecorder?.state === 'recording';
    }

    cancel(): void {
        if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
            this.mediaRecorder.stop();
        }
        if (this.stream) {
            this.stream.getTracks().forEach(track => track.stop());
        }
        this.audioChunks = [];
    }
}
