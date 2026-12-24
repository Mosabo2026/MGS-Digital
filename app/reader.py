"""Local text extraction with OCR fallback. Extracted text is evidence, not a booking."""
import io, re, subprocess, tempfile
from pathlib import Path
import fitz
from PIL import Image, ImageOps

MAX_PAGES=100
Image.MAX_IMAGE_PIXELS=40_000_000

def ocr(image):
    with tempfile.TemporaryDirectory() as tmp:
        p=Path(tmp)/'page.png'; image.thumbnail((2600,3600)); image.save(p)
        try:
            res=subprocess.run(['tesseract',str(p),'stdout','-l','deu+eng'],capture_output=True,timeout=45,check=True)
            return res.stdout.decode('utf-8',errors='replace')
        except (OSError,subprocess.SubprocessError) as e: raise ValueError('OCR fehlgeschlagen. Tesseract mit deu+eng installieren und Seite prüfen.') from e

def read_pages(raw,name):
    if name.lower().endswith('.pdf'):
        with fitz.open(stream=raw,filetype='pdf') as doc:
            if doc.needs_pass: raise ValueError('PDF ist passwortgeschützt.')
            if len(doc)>MAX_PAGES: raise ValueError('Maximal 100 Seiten pro Datei. Bitte aufteilen.')
            result=[]
            for i,page in enumerate(doc):
                text=page.get_text(); mode='Textschicht'
                if len(text.strip())<30:
                    pix=page.get_pixmap(matrix=fitz.Matrix(2,2),alpha=False)
                    text=ocr(Image.open(io.BytesIO(pix.tobytes('png'))));mode='OCR'
                result.append({'page':i+1,'mode':mode,'text':text})
            return result
    if name.lower().endswith(('.png','.jpg','.jpeg','.webp','.tif','.tiff')):
        with Image.open(io.BytesIO(raw)) as im:
            return [{'page':1,'mode':'OCR','text':ocr(ImageOps.exif_transpose(im).convert('RGB'))}]
    raise ValueError('Nur PDF oder Bilddateien erlaubt.')
