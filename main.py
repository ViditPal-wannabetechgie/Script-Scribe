import os
import re
import tempfile
import yt_dlp
from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from google import genai
from supabase import create_client, Client
from youtube_transcript_api import YouTubeTranscriptApi

# 1. Load Environment Variables
load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
BACKEND_API_KEY = os.getenv("BACKEND_API_KEY")
SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_KEY")

# 2. CORS Allowed Origins Setup
allowed_origins_env = os.getenv("ALLOWED_ORIGINS", "*")
origins = [origin.strip() for origin in allowed_origins_env.split(",") if origin.strip()]

app = FastAPI(title="ScriptScribe.ai API")

app.add_middleware(
    CORSMiddleware,
    # Replace with your actual Vercel domain
    allow_origins=[
        "https://scriptscribe.vercel.app",
        "http://localhost:5500",  # Keep for local testing
        "http://127.0.0.1:5500"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 3. Environment Variable Validation
if not GEMINI_API_KEY:
    raise RuntimeError("CRITICAL: GEMINI_API_KEY environment variable is missing.")

# Initialize Clients
ai_client = genai.Client(api_key=GEMINI_API_KEY)
supabase_client: Client = create_client(SUPABASE_URL, SUPABASE_KEY)


# Request Models
class NotesRequest(BaseModel):
    video_url_or_id: str
    mode: str = "detailed"

class ELI5Request(BaseModel):
    term: str


# Ultra-Fast Transcript Extractor with Auto-Generated Captions Support
def extract_transcript(video_url_or_id: str) -> str:
    """Extracts video transcript instantly using youtube-transcript-api (including auto-generated Hindi/English), 
    falling back to yt-dlp audio download only if captions do not exist."""
    match = re.search(r"(?:v=|\/)([0-9A-Za-z_-]{11})", video_url_or_id)
    video_id = match.group(1) if match else video_url_or_id

    # Step 1: Fast Caption Retrieval
    try:
        transcript_list = YouTubeTranscriptApi.list_transcripts(video_id)
        
        # Try manual captions first
        try:
            transcript = transcript_list.find_transcript(['en', 'hi', 'en-IN']).fetch()
        except Exception:
            # Fallback to auto-generated captions (This makes 2-3 hour videos INSTANT if auto-subtitles exist)
            transcript = transcript_list.find_generated_transcript(['en', 'hi', 'en-IN']).fetch()

        return " ".join([entry['text'] for entry in transcript])

    # Step 2: Heavy Audio Fallback (yt-dlp + Gemini Audio API)
    except Exception as e:
        print(f"Captions unavailable ({e}). Falling back to yt-dlp audio download...")
        
        with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tmp_file:
            temp_audio_path = tmp_file.name

        ydl_opts = {
            'format': 'bestaudio/best',
            'outtmpl': temp_audio_path,
            'overwrites': True,
            'quiet': True
        }

        full_url = f"https://www.youtube.com/watch?v={video_id}"

        try:
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                ydl.download([full_url])

            # Upload audio to Gemini
            audio_file = ai_client.files.upload(file=temp_audio_path)

            response = ai_client.models.generate_content(
                model="gemini-3.6-flash",
                contents=[audio_file, "Generate a complete, raw text transcript of this audio file without extra commentary."]
            )
            return response.text

        except Exception as audio_err:
            raise RuntimeError(f"Audio transcription fallback failed: {str(audio_err)}")

        finally:
            if os.path.exists(temp_audio_path):
                os.remove(temp_audio_path)


# Endpoint 1: Generate Notes
@app.post("/generate-notes")
async def generate_notes(payload: NotesRequest, x_api_key: str = Header(None)):
    if x_api_key != BACKEND_API_KEY:
        raise HTTPException(status_code=401, detail="Unauthorized client request.")

    video_input = payload.video_url_or_id
    mode = payload.mode

    match = re.search(r"(?:v=|\/)([0-9A-Za-z_-]{11})", video_input)
    clean_video_id = match.group(1) if match else video_input

    # Step A: Supabase Cache Lookup
    try:
        response = supabase_client.table("notes").select("*").eq("video_id", clean_video_id).eq("mode", mode).execute()
        if response.data and len(response.data) > 0:
            return {
                "status": "success",
                "cached": True,
                "notes": response.data[0]["markdown_content"]
            }
    except Exception as e:
        print(f"Database lookup warning: {e}")

    # Step B: Extract Transcript
    try:
        transcript_text = extract_transcript(clean_video_id)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to retrieve transcript: {str(e)}")

    # Step C: Prompt Configuration
    prompt = f"""
    You are an elite academic professor and study assistant. Transform the following YouTube video transcript into comprehensive, highly detailed university-level lecture notes.
    Synthesis Mode: {mode}

    Structure the markdown as follows:
    # 📚 Comprehensive Lecture Notes

    ## Executive Summary
    - Provide a detailed 3-4 sentence overview of the lecture's core subject matter.

    ## Key Concepts & Definitions
    - **Term/Concept**: Precise definition and contextual importance.
    
    ## Detailed Topic Breakdown
    ### 1. Main Section / Module
    - Exhaustive, step-by-step explanations of the concepts discussed.
    - Include formulas, rules, or logic where applicable.
    - Use key timestamps [MM:SS] to reference specific parts of the video.

    Instructions:
    - Include structured headings, bullet points, key takeaways, and definitions.
    - Format key timestamps as [MM:SS] throughout the notes where relevant.
    - CRITICAL FOR FORMULAS: DO NOT use LaTeX syntax like $\\text{{...}}$ or $$. Write chemical and mathematical formulas in clear, plain readable text (e.g., CH3-COOH, H2SO4, or IUPAC Name = Prefix + Root Word + Suffix).

    ## Key Takeaways & Summary
    - Bulleted list summarizing critical takeaways for exam preparation.

    Transcript:
    {transcript_text}
    """

    # Step D: AI Notes Generation
    try:
        ai_response = ai_client.models.generate_content(
            model="gemini-3.6-flash",
            contents=prompt,
        )
        generated_markdown = ai_response.text
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Gemini AI processing failed: {str(e)}")

    # Step E: Cache Results to Supabase
    try:
        supabase_client.table("notes").insert({
            "video_id": clean_video_id,
            "mode": mode,
            "markdown_content": generated_markdown
        }).execute()
    except Exception as e:
        print(f"Database insert warning: {e}")

    return {
        "status": "success",
        "cached": False,
        "notes": generated_markdown
    }


# Endpoint 2: Dynamic ELI5 Concept Explainer
@app.post("/explain-term")
async def explain_term_api(payload: ELI5Request, x_api_key: str = Header(None)):
    if x_api_key != BACKEND_API_KEY:
        raise HTTPException(status_code=401, detail="Unauthorized client request.")
    
    prompt = f"Explain the term '{payload.term}' in 4 simple bullet points or sentences (ELI5 style). Keep it under 60 words."
    
    try:
        ai_response = ai_client.models.generate_content(
            model="gemini-3.6-flash",
            contents=prompt
        )
        return {"status": "success", "explanation": ai_response.text}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to explain term: {str(e)}")