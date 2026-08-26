// 1. Initialize Supabase Auth Client
const SUPABASE_URL = "https://opxzxhbzgfjqptymzjzo.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_YXv4ai9eUUvFcx-HqBIXwA_Uq0gBEWV";
const supabaseClient = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

let currentUser = null;
let rawMarkdownContent = "";
let synth = window.speechSynthesis;
let isSpeaking = false;

document.addEventListener('DOMContentLoaded', async () => {
    lucide.createIcons();
    initScrollProgress();
    initHotkeys();
    initTextSelectionPopover();
    checkAuthSession();
});

// 2. Auth Session Check & UI Updater
async function checkAuthSession() {
    if (!supabaseClient) return;
    const { data: { session } } = await supabaseClient.auth.getSession();
    currentUser = session?.user || null;
    updateAuthUI();
}

function updateAuthUI() {
    const authBtn = document.getElementById('authBtn');
    if (!authBtn) return;

    if (currentUser) {
        authBtn.innerText = `Sign Out (${currentUser.email.split('@')[0]})`;
        authBtn.onclick = handleSignOut;
    } else {
        authBtn.innerText = "Sign In with Google";
        authBtn.onclick = handleGoogleLogin;
    }
}

async function handleGoogleLogin() {
    if (!supabaseClient) return alert("Supabase configuration missing!");
    await supabaseClient.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.href }
    });
}

async function handleSignOut() {
    if (!supabaseClient) return;
    await supabaseClient.auth.signOut();
    currentUser = null;
    updateAuthUI();
    location.reload();
}

// 3. Scroll Progress Bar
function initScrollProgress() {
    window.addEventListener('scroll', () => {
        const winScroll = document.documentElement.scrollTop;
        const height = document.documentElement.scrollHeight - document.documentElement.clientHeight;
        const progressBar = document.getElementById('scrollProgress');
        if (progressBar) progressBar.style.width = (winScroll / height) * 100 + '%';
    });
}

// 4. Command Palette & Shortcuts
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

// 5. Tab Switcher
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

// 6. Generate Notes Execution (Enforces 5 Free Tries Rule)
async function generateNotes() {
    // 1. Get current free trial count from localStorage (default to 0 if null)
    let trialCount = parseInt(localStorage.getItem('scriptscribe_trial_count') || '0', 10);

    // 2. Block user if they are NOT signed in AND have used 5 or more trials
    if (!currentUser && trialCount >= 5) {
        alert("🔒 You have reached your limit of 5 free note generations! Please sign in with Google to continue using ScriptScribe.");
        handleGoogleLogin();
        return;
    }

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

            // 3. Increment trial count AFTER successful note generation for guests
            if (!currentUser) {
                trialCount += 1;
                localStorage.setItem('scriptscribe_trial_count', trialCount.toString());
            }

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

// 7. Voice Reader (TTS)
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

// 8. Contextual Selection Popover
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

// 9. PDF Exporter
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

// 10. Clean Canvas Handwritten Renderer with LaTeX Stripper & Word Wrap
function renderHandwrittenCanvas(text) {
    const canvas = document.getElementById('handwritingCanvas');
    if (!canvas) return;

    const ctx = canvas.getContext('2d');

    let cleanText = text
        .replace(/\\text\{([^}]+)\}/g, '$1')
        .replace(/\$\$/g, '')
        .replace(/\$/g, '')
        .replace(/\\/g, '')
        .replace(/[#*`_]/g, '');

    const rawLines = cleanText.split('\n');
    let formattedLines = [];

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

    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    for (let y = 60; y < canvas.height; y += 32) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
        ctx.stroke();
    }

    ctx.strokeStyle = "#fca5a5";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(65, 0);
    ctx.lineTo(65, canvas.height);
    ctx.stroke();

    ctx.fillStyle = "#1e3a8a"; 
    ctx.font = "24px 'Caveat', cursive";

    let yPos = 55;
    formattedLines.forEach(line => {
        ctx.fillText(line, 80, yPos);
        yPos += 32;
    });
}

// 11. ELI5 Lookup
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