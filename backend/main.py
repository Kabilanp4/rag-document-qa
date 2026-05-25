# main.py — RAG Document Q&A Backend

from fastapi import FastAPI, UploadFile,File,HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import google.generativeai as genai
from dotenv import load_dotenv
import os
import fitz  # PyMuPDF — extracts text from PDFs
import numpy as np
import faiss  # vector database — stores and searches embeddings

load_dotenv()
genai.configure(api_key=os.getenv("GEMINI_API_KEY"))

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
    )

# ─── IN-MEMORY STORAGE ────────────────────────────────────────────────
# We store everything in memory for now (no database needed).
# This resets when the server restarts — perfect for learning.
#
# chunks      = list of text pieces from the PDF
# faiss_index = the vector database holding all embeddings
# doc_name    = name of the uploaded file

chunks = []
faiss_index = None
doc_name = ""

# ─── CONCEPT: CHUNKING ────────────────────────────────────────────────
# Why do we split the PDF into chunks?
#
# 1. AI models have a token limit — we can't send the whole PDF
# 2. Smaller chunks = more precise answers
# 3. Overlap (50 words) ensures we don't lose context at boundaries
#
# Think of it like cutting a textbook into flashcards.
# Each flashcard has a bit of overlap with the next one
# so no idea gets cut off mid-sentence.

def split_into_chunks(text :str,chunk_size :int=500,overlap : int=50) -> list[str]:
    """
    Splits text into overlapping chunks of words.

    chunk_size = 500 words per chunk
    overlap    = 50 words repeated between consecutive chunks
                 so context isn't lost at boundaries
    """
    words = text.split()
    result=[]
    i =0;
    while i < len(text):
        chunk =" ".join(words[i:i+chunk_size])
        result.append(chunk)

        # Move forward by (chunk_size - overlap)
        # so the next chunk starts 50 words before the end of this one
        i+= chunk_size - overlap


    return result

# ─── CONCEPT: EMBEDDINGS ──────────────────────────────────────────────
# An embedding = a list of numbers representing the MEANING of text.
#
# Example:
# "The cat sat on the mat"  → [0.23, -0.81, 0.44, 0.12, ...]
# "A kitten rested on rug"  → [0.21, -0.79, 0.41, 0.15, ...]
#                              ↑ similar numbers = similar meaning!
#
# "The stock market crashed" → [-0.55, 0.33, -0.22, 0.67, ...]
#                              ↑ very different numbers = different meaning
#
# This is how we find the most relevant chunks for a question —
# we compare the question's embedding to all chunk embeddings
# and return the closest ones.

def get_embedding(text:str) -> list[float]:
    """
    Converts text into a vector (list of numbers) using Gemini.
    Returns a list of 768 floats representing the text's meaning.
    """
    result = genai.embed_content(
        model ="models/gemini-embedding-001",
        content=text,
        task_type="retrieval_document" # optimised for document search
    )
    return result["embedding"]

# ─── UPLOAD ENDPOINT ──────────────────────────────────────────────────
# This endpoint:
# 1. Receives the PDF file from React
# 2. Extracts all text using PyMuPDF
# 3. Splits into chunks
# 4. Converts each chunk to an embedding
# 5. Stores embeddings in FAISS vector database

@app.post("/upload")
async def upload_pdf(file:UploadFile=File(...)):
    global chunks,faiss_index,doc_name

    if not file.filename.endswith(".pdf"):
        raise HTTPException(status_code = 400, detail = "Only PDF files are supported")
    try:
        # ── Step 1: Read the uploaded PDF bytes ─
        pdf_bytes = await file.read()
        doc_name = file.filename

        # ── Step 2: Extract text using PyMuPDF ────────────────────────
        # fitz.open() can open from bytes directly
        # We iterate over each page and extract text
        pdf_doc = fitz.open(stream = pdf_bytes,filetype="pdf")
        full_text = ""
        page_count = 0

        for page in pdf_doc:
            full_text+=page.get_text() # Extracts plain text
            page_count+=1

        pdf_doc.close()

        # print(f"Exctracted text: {len(full_text)}")
        # print(f"First 200 chars: {full_text[:200]}")
        if not full_text.strip():
            raise HTTPException(
                status_code = 400,
                detail="Could not extract text from PDF. It may be a scanned image."
            )
        # ── Step 3: Split into chunks ─
        raw_chunks = split_into_chunks(full_text)
        print(f"raw_chunks : raw_chunks")
        # filter any empty values
        chunks =[c for c in raw_chunks if c.strip()]
        print(f"after filtered chunks: {chunks}")
        # ── Step 4: Get embeddings for every chunk ─────────────────────
        # This is the most time-consuming step —
        # we're making one API call per chunk.
        # For a 10-page PDF with ~20 chunks this takes ~5 seconds.
        embeddings = []
        for chunk in chunks:
            embedding = get_embedding(chunk)
            embeddings.append(embedding)

         # ── Step 5: Build FAISS index ──────────────────────────────────
        # FAISS needs a numpy array of shape (num_chunks, embedding_dim)
        # embedding_dim = 768 for Gemini's text-embedding-004 model

        embeddings_array = np.array(embeddings,dtype="float32")
        # IndexFlatL2 = simple exact search using L2 (Euclidean) distance
        # 768 = the dimension of each embedding vector

        dimension = embeddings_array.shape[1]
        faiss_index = faiss.IndexFlatL2(dimension)
        # Add all embeddings to the index
        faiss_index.add(embeddings_array)

        return {
            "message":     "PDF processed successfully",
            "filename":    doc_name,
            "pages":       page_count,
            "chunks":      len(chunks),
            "total_words": len(full_text.split()),
        }

    except Exception as e:
        print("---upload file logs exception---",file)
        raise HTTPException(status_code = 500,
                            detail=str(e))



# ─── QUESTION REQUEST SHAPE

class QuestionRequest(BaseModel):
    question:str
    top_k:int=3 # how many chunks to retrieve (3 is a good default)

 # ─── ASK ENDPOINT ─────────────────────────────────────────────────────
# This endpoint:
# 1. Converts the user's question to an embedding
# 2. Searches FAISS for the top_k most similar chunks
# 3. Builds a prompt with those chunks + the question
# 4. Sends to Gemini and returns the answer

@app.post("/ask")
async def ask_question(request:QuestionRequest):
    # check if PDF content is available
    if faiss_index is None or not chunks:
        raise HTTPException(
            status_code=400,
            detail="No document uploaded. Please upload a PDF first."
        )

    if not request.question.strip():
        raise HTTPException(status_code=400, detail="Question cannot be empty")

    try:
        # ── Step 1: Embed the question ─────────────────────────────────
        # Same embedding model, but task_type is now "retrieval_query"
        # (optimised for searching, not storing)

        question_embedding = genai.embed_content(
            model="models/gemini-embedding-001",
            content=request.question,
            task_type="retrieval_query"
        )["embedding"]

        # Convert to numpy array — FAISS needs float32
        question_vector = np.array([question_embedding], dtype="float32")

        # ── Step 2: Search FAISS for most relevant chunks ──────────────
        # faiss_index.search() returns:
        # distances = how similar each result is (lower = more similar)
        # indices   = which chunks matched (index into our chunks list)

        distances, indices = faiss_index.search(question_vector, request.top_k)

         # Get the actual text of the top matching chunks
        relevant_chunks = [chunks[i] for i in indices[0] if i<len(chunks)]
         # ── Step 3: Build the RAG prompt ───────────────────────────────
        # This is the core of RAG — we give the AI the relevant context
        # and tell it to answer ONLY based on that context.
        # This prevents hallucination (AI making things up).

        context = "\n\n---\n\n".join([
            f"Chunk {i+1} :\n{chunk}"
            for i,chunk in enumerate(relevant_chunks)
        ])

        rag_prompt = f"""You are a helpful assistant that answers questions about documents.

        Use ONLY the following excerpts from the document to answer the question.
        If the answer is not in the excerpts, say "I couldn't find that information in the document."
        Do not use any outside knowledge.

        Document excerpts:
        {context}

        Question: {request.question}

        Answer:"""

        # ── Step 4: Send to Gemini ──
        model = genai.GenerativeModel("gemini-flash-latest")
        response = model.generate_content(rag_prompt)

        return {
            "answer":          response.text,
            "source_chunks":   relevant_chunks,
            "chunks_used":     len(relevant_chunks),
            "document":        doc_name,
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/health")
def health():
    return {"status": "ok"}