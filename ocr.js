// ocr.js
// 文字辨識（OCR）功能：開鏡頭拍照 或 上傳圖片 → 框選裁切 → Tesseract 離線辨識 → 填入收件人/寄件人表單
// 全部在 popup 內完成，不開獨立視窗，避免影響填入網頁的功能
// 不修改既有 popup.js / content.js 的任何邏輯，獨立運作（用 IIFE 包起來避免變數衝突）

(function () {
  let ocrVideo, ocrCanvas, ocrCropCanvas;
  let ocrStartCameraBtn, ocrCaptureBtn, ocrRetakeBtn, ocrCropBtn;
  let ocrUploadInput, ocrStatusEl, ocrTextInput;
  let ocrCameraWrapper, ocrCropWrapper, ocrCropHint, ocrContent;
  let ocrCroppedWrap, ocrCroppedPreview;

  let stream = null;
  let shotImageData = null;
  let shotImage = new Image();
  let isDragging = false;
  let startX = 0, startY = 0, endX = 0, endY = 0;

  function initOcr() {
    ocrVideo          = document.getElementById('ocrVideo');
    ocrCanvas         = document.getElementById('ocrCanvas');
    ocrCropCanvas     = document.getElementById('ocrCropCanvas');
    ocrStartCameraBtn = document.getElementById('ocrStartCameraBtn');
    ocrCaptureBtn     = document.getElementById('ocrCaptureBtn');
    ocrRetakeBtn      = document.getElementById('ocrRetakeBtn');
    ocrCropBtn        = document.getElementById('ocrCropBtn');
    ocrUploadInput    = document.getElementById('ocrUploadInput');
    ocrStatusEl       = document.getElementById('ocrStatus');
    ocrTextInput      = document.getElementById('ocrTextInput');
    ocrCameraWrapper  = document.getElementById('ocrCameraWrapper');
    ocrCropWrapper    = document.getElementById('ocrCropWrapper');
    ocrCropHint       = document.getElementById('ocrCropHint');
    ocrContent        = document.getElementById('ocrContent');
    ocrCroppedWrap    = document.getElementById('ocrCroppedWrap');
    ocrCroppedPreview = document.getElementById('ocrCroppedPreview');

    if (!ocrStartCameraBtn) {
      // OCR 區塊不存在於這個頁面，跳過初始化
      return;
    }

    // ── 「文字辨識」按鈕：點擊即觸發開鏡頭（與「掃描 QR Code」行為一致），
    //    成功取得鏡頭權限後才展開下方鏡頭畫面、上傳圖片、辨識結果區域 ──
    ocrStartCameraBtn.addEventListener('click', async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
        });
        ocrVideo.srcObject = stream;
        ocrCameraWrapper.style.display = '';
        ocrCaptureBtn.style.display = '';
        ocrContent.style.display = '';
        setOcrStatus('鏡頭已開啟，對準文字後按「拍照」，或上傳圖片', '');
      } catch (e) {
        // 鏡頭授權失敗：隱藏鏡頭畫面與拍照按鈕（避免顯示空白黑畫面），
        // 但仍展開內容區域，讓使用者可以改用「上傳圖片」
        ocrCameraWrapper.style.display = 'none';
        ocrCaptureBtn.style.display = 'none';
        ocrContent.style.display = '';
        setOcrStatus('無法開啟鏡頭：' + e.message + '（可改用上傳圖片）', 'error');
      }
    });

    // ── 拍照 ──
    ocrCaptureBtn.addEventListener('click', () => {
      if (!stream) return;
      ocrCanvas.width  = ocrVideo.videoWidth;
      ocrCanvas.height = ocrVideo.videoHeight;
      const ctx = ocrCanvas.getContext('2d');
      ctx.drawImage(ocrVideo, 0, 0);
      shotImageData = ocrCanvas.toDataURL('image/png');
      showCropMode();
    });

    // ── 上傳圖片（取代拍照的另一種輸入方式，適合電腦前鏡頭畫質不佳的情境）──
    ocrUploadInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        // 上傳圖片不經過 ocrCanvas/video，所以要先把圖片畫到 ocrCanvas，
        // 讓後續的裁切座標換算邏輯（依賴 ocrCanvas.width/height）能正常運作
        const tempImg = new Image();
        tempImg.onload = () => {
          ocrCanvas.width  = tempImg.naturalWidth;
          ocrCanvas.height = tempImg.naturalHeight;
          const ctx = ocrCanvas.getContext('2d');
          ctx.drawImage(tempImg, 0, 0);
          shotImageData = ocrCanvas.toDataURL('image/png');
          showCropMode();
        };
        tempImg.src = ev.target.result;
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    });

    // ── 重拍 ──
    ocrRetakeBtn.addEventListener('click', () => {
      showCameraMode();
      ocrCroppedWrap.classList.remove('visible');
      ocrTextInput.value = '';
      setOcrStatus('請重新對準文字後按「拍照」，或上傳圖片', '');
    });

    // ── 裁切框拖曳（滑鼠）──
    ocrCropCanvas.addEventListener('mousedown', e => {
      isDragging = true;
      const p = getPos(e);
      startX = p.x; startY = p.y; endX = p.x; endY = p.y;
    });
    ocrCropCanvas.addEventListener('mousemove', e => {
      if (!isDragging) return;
      const p = getPos(e);
      endX = p.x; endY = p.y;
      drawSelectionBox();
    });
    ocrCropCanvas.addEventListener('mouseup', () => {
      isDragging = false;
      normalizeCoordinates();
    });

    // ── 裁切框拖曳（觸控）──
    ocrCropCanvas.addEventListener('touchstart', e => {
      e.preventDefault();
      isDragging = true;
      const p = getPos(e.touches[0]);
      startX = p.x; startY = p.y; endX = p.x; endY = p.y;
    }, { passive: false });
    ocrCropCanvas.addEventListener('touchmove', e => {
      e.preventDefault();
      if (!isDragging) return;
      const p = getPos(e.touches[0]);
      endX = p.x; endY = p.y;
      drawSelectionBox();
    }, { passive: false });
    ocrCropCanvas.addEventListener('touchend', () => {
      isDragging = false;
      normalizeCoordinates();
    });

    // ── 裁切並辨識 ──
    ocrCropBtn.addEventListener('click', async () => {
      const x = Math.min(startX, endX);
      const y = Math.min(startY, endY);
      const w = Math.abs(endX - startX);
      const h = Math.abs(endY - startY);

      if (w < 20 || h < 20) {
        setOcrStatus('⚠ 框選範圍太小，請重新框選文字區域', 'error');
        return;
      }

      if (!shotImage.naturalWidth || !ocrCanvas.width) {
        setOcrStatus('⚠ 圖片尚未準備好，請稍候再試一次', 'error');
        return;
      }

      const scaleX = ocrCanvas.width  / ocrCropCanvas.width;
      const scaleY = ocrCanvas.height / ocrCropCanvas.height;

      const rx = Math.round(x * scaleX);
      const ry = Math.round(y * scaleY);
      const rw = Math.round(w * scaleX);
      const rh = Math.round(h * scaleY);

      const processedCanvas = preprocessCrop(ocrCanvas, rx, ry, rw, rh);

      ocrCroppedPreview.src = processedCanvas.toDataURL('image/png');
      ocrCroppedWrap.classList.add('visible');

      processedCanvas.toBlob(async (blob) => {
        ocrCropBtn.disabled = true;
        setOcrStatus('辨識中...', 'scanning');

        try {
          const worker = await getOcrWorker();
          const result = await worker.recognize(blob);
          const text = result.data.text.trim();
          ocrTextInput.value = text || '（辨識不到文字，請重新框選或調整光線）';
          setOcrStatus('✓ 辨識完成！請確認文字後選擇填入位置', 'done');
        } catch (e) {
          setOcrStatus('辨識失敗：' + e.message, 'error');
          console.error('OCR 錯誤詳情:', e);
        }
        ocrCropBtn.disabled = false;
      }, 'image/png');
    });

    // ── 填入收件人/寄件人 ──
    // 辨識結果僅供查看，不提供填入表單功能
  }

  // ── Tesseract Worker（離線版本，建立一次後重複使用，避免每次辨識都重新初始化）──
  // 路徑對應專案內的 lib/ 資料夾（與既有 lib/tesseract.js、lib/zxing-browser.js 同層）
  let ocrWorkerPromise = null;
  function getOcrWorker() {
    if (!ocrWorkerPromise) {
      setOcrStatus('首次使用，載入語言包中...', 'scanning');
      ocrWorkerPromise = Tesseract.createWorker('chi_tra+eng', 1, {
        workerPath: chrome.runtime.getURL('lib/worker.min.js'),
        corePath: chrome.runtime.getURL('lib/tesseract-core/'),
        langPath: chrome.runtime.getURL('lib/lang-data/'),
        workerBlobURL: false,
        cacheMethod: 'none' // popup 環境的 IndexedDB 快取容易失效，改成每次都讀本地檔案，反而更穩定快速
      });
    }
    return ocrWorkerPromise;
  }

  // ── 進入裁切模式 ──
  function showCropMode() {
    ocrCameraWrapper.style.display = 'none';
    ocrCaptureBtn.style.display = 'none';
    ocrCropWrapper.classList.add('visible');
    ocrCropHint.style.display = 'block';
    ocrRetakeBtn.style.display  = 'block';
    ocrCropBtn.style.display    = 'block';
    document.querySelector('label[for="ocrUploadInput"]').style.display = 'none';

    ocrCropBtn.disabled = true;
    shotImage.src = shotImageData;
    waitForImageReady(shotImage, () => {
      const displayW = ocrCropWrapper.clientWidth;
      const displayH = Math.round(shotImage.naturalHeight * displayW / shotImage.naturalWidth);
      ocrCropCanvas.width  = displayW;
      ocrCropCanvas.height = displayH;
      const ctx = ocrCropCanvas.getContext('2d');
      ctx.drawImage(shotImage, 0, 0, displayW, displayH);
      ocrCropBtn.disabled = false;
    });

    startX = 0; startY = 0; endX = 0; endY = 0;
    setOcrStatus('用手指或滑鼠框選你要辨識的文字區域', '');
  }

  // ── 回到拍照/上傳模式（重拍/重選時呼叫）──
  // 注意：鏡頭畫面與拍照按鈕是否顯示，取決於 stream 是否存在
  //（如果使用者一開始是用「上傳圖片」進來的，stream 會是 null，回來時鏡頭畫面應維持隱藏）
  function showCameraMode() {
    ocrCropWrapper.classList.remove('visible');
    ocrCropHint.style.display = 'none';
    ocrRetakeBtn.style.display = 'none';
    ocrCropBtn.style.display   = 'none';
    document.querySelector('label[for="ocrUploadInput"]').style.display = '';

    if (stream) {
      ocrCameraWrapper.style.display = '';
      ocrCaptureBtn.style.display = '';
      ocrCaptureBtn.disabled = false;
    } else {
      ocrCameraWrapper.style.display = 'none';
      ocrCaptureBtn.style.display = 'none';
    }
  }

  // 輪詢檢查圖片是否真正載入完成
  // 不能只依賴 onload 事件 -- 同一個 Image 物件重複賦值 src 時，
  // 部分瀏覽器不會穩定觸發 onload，因此改用輪詢檢查 complete + naturalWidth
  function waitForImageReady(imgEl, callback) {
    if (imgEl.complete && imgEl.naturalWidth > 0) {
      callback();
      return;
    }
    const checkInterval = setInterval(() => {
      if (imgEl.complete && imgEl.naturalWidth > 0) {
        clearInterval(checkInterval);
        callback();
      }
    }, 30);
  }

  function getPos(e) {
    const rect = ocrCropCanvas.getBoundingClientRect();
    const clientX = e.clientX || (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
    const clientY = e.clientY || (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
    return {
      x: Math.round((clientX - rect.left) * (ocrCropCanvas.width / rect.width)),
      y: Math.round((clientY - rect.top) * (ocrCropCanvas.height / rect.height))
    };
  }

  function normalizeCoordinates() {
    const realStartX = Math.min(startX, endX);
    const realStartY = Math.min(startY, endY);
    const realEndX   = Math.max(startX, endX);
    const realEndY   = Math.max(startY, endY);
    startX = realStartX; startY = realStartY;
    endX   = realEndX;   endY   = realEndY;
  }

  // 畫選取框
  function drawSelectionBox() {
    if (!shotImage.complete || shotImage.naturalWidth === 0) return;

    const ctx = ocrCropCanvas.getContext('2d');
    ctx.clearRect(0, 0, ocrCropCanvas.width, ocrCropCanvas.height);
    ctx.drawImage(shotImage, 0, 0, ocrCropCanvas.width, ocrCropCanvas.height);

    const x = Math.min(startX, endX);
    const y = Math.min(startY, endY);
    const w = Math.abs(endX - startX);
    const h = Math.abs(endY - startY);

    if (w < 5 || h < 5) return;

    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, 0, ocrCropCanvas.width, ocrCropCanvas.height);

    ctx.drawImage(
      shotImage,
      x * (shotImage.naturalWidth / ocrCropCanvas.width),
      y * (shotImage.naturalHeight / ocrCropCanvas.height),
      w * (shotImage.naturalWidth / ocrCropCanvas.width),
      h * (shotImage.naturalHeight / ocrCropCanvas.height),
      x, y, w, h
    );

    ctx.strokeStyle = '#4fc3f7';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    const cs = 12;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].forEach(([cx, cy]) => {
      const dx = cx === x ? 1 : -1;
      const dy = cy === y ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(cx, cy + dy * cs);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + dx * cs, cy);
      ctx.stroke();
    });
  }

  // 前處理：裁切 + 自適應二值化（手寫文字增強，以局部區域決定黑白，不受背景明暗不均影響）
  function preprocessCrop(srcCanvas, cx, cy, cw, ch) {
    const outW = cw;
    const outH = ch;

    const out = document.createElement('canvas');
    out.width  = outW;
    out.height = outH;
    const ctx = out.getContext('2d');
    ctx.drawImage(srcCanvas, cx, cy, cw, ch, 0, 0, outW, outH);

    const imgData = ctx.getImageData(0, 0, outW, outH);
    const d = imgData.data;
    const gray = new Uint8Array(outW * outH);
    for (let i = 0; i < outW * outH; i++) {
      gray[i] = Math.round(d[i*4]*0.299 + d[i*4+1]*0.587 + d[i*4+2]*0.114);
    }

    const blockSize = 41;
    const C = 8;
    const half = Math.floor(blockSize / 2);
    const W1 = outW + 1;
    const integral = new Float64Array(W1 * (outH + 1));
    for (let y = 1; y <= outH; y++) {
      for (let x = 1; x <= outW; x++) {
        integral[y*W1+x] =
          gray[(y-1)*outW+(x-1)]
          + integral[(y-1)*W1+x]
          + integral[y*W1+(x-1)]
          - integral[(y-1)*W1+(x-1)];
      }
    }
    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const x1 = Math.max(0, x-half), y1 = Math.max(0, y-half);
        const x2 = Math.min(outW-1, x+half), y2 = Math.min(outH-1, y+half);
        const count = (x2-x1+1)*(y2-y1+1);
        const sum = integral[(y2+1)*W1+(x2+1)] - integral[y1*W1+(x2+1)] - integral[(y2+1)*W1+x1] + integral[y1*W1+x1];
        const v = gray[y*outW+x] < (sum/count) - C ? 0 : 255;
        const idx = (y*outW+x)*4;
        d[idx]=d[idx+1]=d[idx+2]=v; d[idx+3]=255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return out;
  }

  function setOcrStatus(msg, type) {
    ocrStatusEl.textContent = msg;
    ocrStatusEl.className = 'ocr-status ' + type;
  }

  document.addEventListener('DOMContentLoaded', initOcr);
})();
