document.addEventListener('DOMContentLoaded', () => {
    lucide.createIcons();
    initScrollProgress();
    initHotkeys();
    initTextSelectionPopover();
});

let rawMarkdownContent = "";
let synth = window.speechSynthesis;
let isSpeaking = false;

// 1. Scroll Progress Bar
function initScrollProgress() {
    window.addEventListener('scroll', () => {
        const winScroll = document.documentElement.scrollTop;
        const height = document.documentElement.scrollHeight - document.documentElement.clientHeight;
        const progressBar = document.getElementById('scrollProgress');
        if (progressBar) progressBar.style.width = (winScroll / height) * 100 + '%';
    });
}

// 2. Command Palette & Shortcuts
function toggleCommandPalette() {
    const palette = document.getElementById('commandPalette');
    if (palette) palette.classList.toggle('hidden');
}

function initHotkeys() {
    document.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
            e.preventDefault();
            toggleCommandPalette();
        }
    });
}

// 3. Tab Switcher (Digital & Handwritten Only)
function switchTab(view) {
    const tabs = ['digital', 'handwritten'];
    tabs.forEach(t => {
        const btn = document.getElementById(`tab${t.charAt(0).toUpperCase() + t.slice(1)}`);
        const viewEl = document.getElementById(`${t}View`);
        if (!btn || !viewEl) return;

        if (t === view) {
            btn.className = "px-3 py-1.5 rounded-lg text-xs font-semibold bg-brand-600 text-white transition-all";
            viewEl.classList.remove('hidden');
        } else {
            btn.className = "px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-400 hover:text-white transition-all";
            viewEl.classList.add('hidden');
        }
    });

    if (view === 'handwritten' && rawMarkdownContent) {
        renderHandwrittenCanvas(rawMarkdownContent);
    }
}

// 4. Generate Notes Execution & Timestamps
async function generateNotes() {
    const rawInput = document.getElementById("videoUrl").value.trim();
    const mode = document.getElementById("mode").value;
    const statusContainer = document.getElementById("statusContainer");
    const statusText = document.getElementById("statusText");

    if (!rawInput) return alert("Please enter a YouTube Video URL or ID.");

    const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=)([^#\&\?]*).*/;
    const match = rawInput.match(regExp);
    const videoId = (match && match[2].length === 11) ? match[2] : rawInput;

    document.getElementById("playerContainer").innerHTML = `
        <iframe id="ytPlayer" class="w-full h-full rounded-xl" src="https://www.youtube.com/embed/${videoId}?enablejsapi=1" frameborder="0" allowfullscreen></iframe>
    `;

    statusContainer.classList.remove("hidden");
    statusText.innerText = "Extracting transcript & generating notes...";

    try {
        const response = await fetch("http://127.0.0.1:8000/generate-notes", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "x-api-key": "my-secret-client-key-123"
            },
            body: JSON.stringify({ video_url_or_id: videoId, mode: mode })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.detail || "Server error occurred");
        }

        if (data.status === "success") {
            rawMarkdownContent = data.notes;
            
            let htmlContent = marked.parse(rawMarkdownContent);
            htmlContent = htmlContent.replace(/\[(\d{2}):(\d{2})\]/g, (match, m, s) => {
                const totalSeconds = parseInt(m) * 60 + parseInt(s);
                return `<button onclick="seekVideo(${totalSeconds})" class="px-1.5 py-0.5 rounded bg-brand-600/20 text-brand-500 font-mono text-xs hover:bg-brand-600 hover:text-white transition-all">${match}</button>`;
            });

            document.getElementById("notesOutput").innerHTML = htmlContent;
            confetti({ particleCount: 100, spread: 70, origin: { y: 0.6 } });

            statusText.innerText = data.cached ? "Loaded from database cache!" : "Done!";
            setTimeout(() => statusContainer.classList.add("hidden"), 3000);
        }
    } catch (err) {
        statusText.innerText = "Error: " + err.message;
    }
}

// Player Seek Function
function seekVideo(seconds) {
    const iframe = document.getElementById("ytPlayer");
    if (iframe) {
        iframe.contentWindow.postMessage(JSON.stringify({
            'event': 'command',
            'func': 'seekTo',
            'args': [seconds, true]
        }), '*');
    }
}

// 5. Voice Reader (TTS)
function toggleAudioSpeech() {
    if (isSpeaking) {
        synth.cancel();
        isSpeaking = false;
        document.getElementById('speechBtn').classList.remove('text-brand-500');
    } else {
        if (!rawMarkdownContent) return;
        const cleanText = rawMarkdownContent.replace(/[#*`_$]/g, '');
        const utterance = new SpeechSynthesisUtterance(cleanText.substring(0, 500));
        utterance.onend = () => {
            isSpeaking = false;
            document.getElementById('speechBtn').classList.remove('text-brand-500');
        };
        synth.speak(utterance);
        isSpeaking = true;
        document.getElementById('speechBtn').classList.add('text-brand-500');
    }
}

// 6. Contextual Selection Popover
function initTextSelectionPopover() {
    const popover = document.getElementById('selectionPopover');
    const digitalView = document.getElementById('digitalView');

    if (!digitalView || !popover) return;

    digitalView.addEventListener('mouseup', (e) => {
        const selectedText = window.getSelection().toString().trim();
        if (selectedText.length > 0) {
            popover.style.top = `${e.clientY - 40}px`;
            popover.style.left = `${e.clientX}px`;
            popover.classList.remove('hidden');
        } else {
            popover.classList.add('hidden');
        }
    });
}

function popoverAction(action) {
    const selectedText = window.getSelection().toString().trim();
    alert(`${action.toUpperCase()} action on: "${selectedText}"`);
    document.getElementById('selectionPopover').classList.add('hidden');
}

// 7. PDF Exporter
function exportToPDF() {
    const isHandwrittenVisible = !document.getElementById('handwrittenView').classList.contains('hidden');
    let sourceElement = isHandwrittenVisible ? document.getElementById('handwritingCanvas') : document.getElementById('digitalView');

    if (!sourceElement) return alert("Nothing available to export!");

    const originalStyle = sourceElement.style.cssText;
    sourceElement.style.maxHeight = 'none';
    sourceElement.style.overflow = 'visible';

    const opt = {
        margin:       [10, 10, 10, 10],
        filename:     isHandwrittenVisible ? 'ScriptScribe_Handwritten_Notes.pdf' : 'ScriptScribe_Digital_Notes.pdf',
        image:        { type: 'jpeg', quality: 0.98 },
        html2canvas:  { scale: 2, useCORS: true },
        jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak:    { mode: ['avoid-all', 'css', 'legacy'] }
    };

    html2pdf().set(opt).from(sourceElement).save().then(() => {
        sourceElement.style.cssText = originalStyle;
    });
}

// 8. Clean Canvas Handwritten Renderer with LaTeX Stripper & Word Wrap
function renderHandwrittenCanvas(text) {
    const canvas = document.getElementById('handwritingCanvas');
    if (!canvas) return;

    const ctx = canvas.getContext('2d');

    // Clean Markdown AND LaTeX commands
  // Clean Markdown AND LaTeX commands
    let cleanText = text
        .replace(/\\text\{([^}]+)\}/g, '$1')  // Removes \text{...}
        .replace(/\$\$/g, '')                 // Removes $$
        .replace(/\$/g, '')                  // Removes $
        .replace(/\\/g, '')                  // Removes leftover backslashes
        .replace(/[#*`_]/g, '');             // Removes markdown syntax

    const rawLines = cleanText.split('\n');
    let formattedLines = [];

    // Word Wrap Logic for Canvas
    ctx.font = "24px 'Caveat', cursive";
    const maxWidth = canvas.width - 120;

    rawLines.forEach(line => {
        if (!line.trim()) return;
        const words = line.split(' ');
        let currentLine = '';

        words.forEach(word => {
            const testLine = currentLine + word + ' ';
            const metrics = ctx.measureText(testLine);
            if (metrics.width > maxWidth && currentLine !== '') {
                formattedLines.push(currentLine.trim());
                currentLine = word + ' ';
            } else {
                currentLine = testLine;
            }
        });
        if (currentLine) formattedLines.push(currentLine.trim());
    });

    canvas.height = Math.max(800, formattedLines.length * 36 + 100);

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Notebook ruled lines
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    for (let y = 60; y < canvas.height; y += 32) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
        ctx.stroke();
    }

    // Left margin
    ctx.strokeStyle = "#fca5a5";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(65, 0);
    ctx.lineTo(65, canvas.height);
    ctx.stroke();

    // Render Text
    ctx.fillStyle = "#1e3a8a"; 
    ctx.font = "24px 'Caveat', cursive";

    let yPos = 55;
    formattedLines.forEach(line => {
        ctx.fillText(line, 80, yPos);
        yPos += 32;
    });
}

// 9. ELI5 Lookup
async function explainTerm() {
    const input = document.getElementById("eli5Input").value.trim();
    const resultDiv = document.getElementById("eli5Result");
    if (!input) return;

    resultDiv.classList.remove("hidden");
    resultDiv.innerHTML = "<em>Analyzing term with Gemini...</em>";

    try {
        const response = await fetch("http://127.0.0.1:8000/explain-term", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "x-api-key": "my-secret-client-key-123"
            },
            body: JSON.stringify({ term: input })
        });
        const data = await response.json();
        resultDiv.innerHTML = `<strong>ELI5 for "${input}":</strong><br/>${marked.parse(data.explanation)}`;
    } catch (err) {
        resultDiv.innerHTML = `Failed to fetch explanation: ${err.message}`;
    }
}

// Copy Markdown
function copyToClipboard() {
    if (!rawMarkdownContent) return;
    navigator.clipboard.writeText(rawMarkdownContent);
    alert("Copied to clipboard!");
}