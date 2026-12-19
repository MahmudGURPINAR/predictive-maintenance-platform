# Kestirim SCADA — XAI Komuta Merkezi (V2)

Endüstriyel makinelerden gelen çoklu sensör akışlarını gerçek zamanlı işleyen, **Kalan Faydalı Ömür (RUL)** tahmini ve **5 sınıflı arıza teşhisi** yapan, **maliyet duyarlı eşik optimizasyonu (ROI)** uygulayan, her kararını düşük gecikmeli **SHAP (`TreeExplainer`)** ile açıklayan ve Türkçe bakım reçetesi üreten uçtan uca **SCADA Kestirimci Bakım Platformu**.

> **Sıfır Sahte (Mock) Veri Garantisi:** Platformun hiçbir katmanında `Math.random()`, sabit sahte metrik veya uydurma SHAP çıktısı kullanılmaz. Tüm tahminler, alarmlar, maliyet eğrileri ve simülasyon akışları eğitimde görülmemiş gerçek test verileri ile eğitilmiş ML/DL modellerinden ve FastAPI backend'den gelir.

### V2 Yenilikleri
- **Vercel / Geist Tasarım Sistemi + Koyu/Açık Tema:** Varsayılan göz yormayan mat Koyu tema (`#0A0A0A`) + tek tık Açık tema (`[data-theme="light"]`, `localStorage` kalıcı, FOUC önleyici), `28×28` monochrome inline SVG logo, adaptif [favicon.svg](frontend/public/favicon.svg) ve `tabular-nums` monospace canlı metrikler.
- **Saf Frontend CSV Dışa Aktarma (`\uFEFF` UTF-8 BOM + OWASP CSV-Injection Korumalı):** Canlı Alarm Akışı, Makine Alarm Geçmişi ve Makine Detay & XAI (+ ilk 5 SHAP + Türkçe bakım reçetesi) tek tıkla Excel uyumlu indirilebilir.
- **Satır-İçi Onaylı Alarm Temizleme:** Canlı Alarm Akışında `Alarmları Temizle` → `Onayla / İptal` akışı `DELETE /api/v1/alarms` ile SQLite geçmişini temizler ve WebSocket `alarms_cleared` yayınıyla üst bar sayacını anında `0`'a sıfırlar.
- **Netleştirilmiş Kritik Geçiş & Türkçe Harf Koruması:** Aynı `ACİL MÜDAHALE` bandındaki arıza sınıfı değişimleri `KRİTİK SINIF DEĞİŞİMİ: HDF → PWF` biçiminde raporlanır; teknik ifadelerdeki noktalı `İ` (`/WS/LİVE`, `İDLE`) taşmaları tamamen kaldırılmıştır.

---

## 1. Mimari Genel Bakış

```text
[NASA FD001 & AI4I 2020 Görülmemiş Test Profilleri / Harici ESP32 IoT]
                          │
       POST /api/v1/telemetry  (veya Entegre FleetReplaySimulator)
                          ▼
┌──────────────────────────────────────────────────────────────────────┐
│ FastAPI Backend (backend/main.py, :8000)                             │
│  ├─ Motor A (NASA RUL): PyTorch LSTM + XGBoost TreeExplainer (SHAP)  │
│  ├─ Motor B (AI4I Fault): XGBoost Weighted + 5-Class + TreeExplainer │
│  ├─ Sağlık Skoru (0-100): NORMAL / BAKIM PLANLA / ACİL MÜDAHALE      │
│  ├─ Kural Tabanlı Türkçe Bakım Reçetesi & Anti-Spam Alarm Geçişleri  │
│  ├─ SQLite WAL Kalıcı Depolama (telemetry_logs, alarms)              │
│  └─ WS /ws/live Canlı SCADA Yayını                                   │
└──────────────────────────────────────────────────────────────────────┘
                          │  REST + WebSocket
                          ▼
┌──────────────────────────────────────────────────────────────────────┐
│ SCADA Komuta Merkezi (frontend/, React + Vite + Tailwind + Recharts) │
│  1. Canlı Filo İzleme & Alarm Akışı (6 Makine + Dinamik ESP32 IoT)   │
│  2. Makine Detay & XAI Deep Dive (Canlı Trend + SHAP + Reçete)       │
│  3. What-If & Maliyet/ROI Simülatörü (Sıfır DB Yazma + 91 Eşik)      │
│  4. Model Laboratuvarı (4 RUL + 6 İkili + 5x5 Matris + Özellikler)   │
└──────────────────────────────────────────────────────────────────────┘
```

### 6 Makinelik Canlı Filo (`simulator/replay_stream.py`)
- **Motor A — Turbofan Motorları (`nasa_rul`, NASA C-MAPSS FD001 görülmemiş `test_FD001.txt`):**
  - `MCH-001` (Ünite #12 — Sağlıklı, 217 döngü)
  - `MCH-002` (Ünite #17 — Yavaş Aşınan, 165 döngü)
  - `MCH-003` (Ünite #34 — Kritik, 203 döngü)
- **Motor B — Endüstriyel Tezgahlar (`ai4i_fault`, AI4I 2020 görülmemiş `%15` test bölmesi):**
  - `MCH-004` (Sağlıklı, 120 döngü)
  - `MCH-005` (Yavaş Aşınan / Termal Risk, 120 döngü)
  - `MCH-006` (Kritik Arıza Profili: `HDF/OSF/PWF/TWF`, 120 döngü)
- **Donanımdan Bağımsız ESP32/IoT Desteği:** `POST /api/v1/telemetry` uç noktasına `source_type: "iot_esp32"` gönderen harici cihazlar sensör imzasına göre otomatik olarak Motor A veya Motor B'ye yönlendirilir ve Sekme 1'de dinamik olarak belirir.

---

## 2. Önkoşullar ve Kurulum

### Sistem Gereksinimleri
- **İşletim Sistemi:** Windows x64 (PowerShell)
- **Python:** `3.13.5` (`.venv` sanal ortamı)
- **Node.js / npm:** `Node.js v24+`, `npm 11+`
- *(Opsiyonel)* NVIDIA GPU + CUDA `12.6` (PyTorch LSTM GPU hızlandırması için; yoksa CPU otomatik kullanılır)

### Adım 1 — Python Ortamı ve Bağımlılıklar
```powershell
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
```
*(Opsiyonel — NVIDIA CUDA 12.6 GPU desteği için):*
```powershell
.\.venv\Scripts\pip.exe install torch --index-url https://download.pytorch.org/whl/cu126
```

### Adım 2 — Frontend Bağımlılıkları
```powershell
cd frontend
npm install
cd ..
```

---

## 3. Çalıştırma Adımları (Kopyala-Yapıştır)

Eğitilmiş modeller (`ml/models/`), raporlar (`ml/reports/`) ve görülmemiş test simülasyon profilleri (`data/processed/`) hazır olduğundan Windows'ta tek tıkla veya iki terminalle platformu başlatabilirsiniz:

### Tek Tıkla Başlatma (Windows)
Proje kökündeki **`Baslat.bat`** dosyasına çift tıklayın (veya PowerShell'de `.\Baslat.bat`). Betik `.venv` ve `frontend/node_modules` kontrollerini yapar, Backend (`:8000`) ve Frontend (`:5173`) pencerelerini açar, `/health` hazır olunca tarayıcıda `http://127.0.0.1:5173` adresini otomatik başlatır.

### Manuel Başlatma — Terminal 1: FastAPI Backend & Entegre Simülatör (`:8000`)
```powershell
.\.venv\Scripts\uvicorn.exe backend.main:app --host 127.0.0.1 --port 8000
```
- **Swagger / OpenAPI:** `http://127.0.0.1:8000/docs`
- **Sağlık Kontrolü:** `http://127.0.0.1:8000/api/v1/health`

### Terminal 2 — SCADA Frontend Komuta Merkezi (`:5173`)
```powershell
cd frontend
npm run dev
```
- Tarayıcıda açın: **`http://127.0.0.1:5173`** (veya `http://localhost:5173`)
- Üst kontrol çubuğundan **`Başlat`** (`1x` / `5x` / `10x`) butonuna basarak 6 makinenin canlı akışını başlatabilirsiniz.

### Terminal 3 (Opsiyonel) — Bağımsız Harici CLI / ESP32-IoT Akışı
Backend çalışırken bağımsız HTTP istemcisiyle `iot_esp32` veya `native` telemetri basmak için:
```powershell
.\.venv\Scripts\python.exe -m simulator.replay_stream --speed 5 --source-mode iot_esp32
```
*(Yardım ve tüm bayraklar için: `.\.venv\Scripts\python.exe -m simulator.replay_stream --help`)*

### (Opsiyonel) Modelleri Ham Veriden Sıfırdan Eğitme
Ham veri dosyaları (`train_FD001.txt`, `test_FD001.txt`, `RUL_FD001.txt`, `ai4i2020.csv`) `data/raw/` altında mevcutsa:
```powershell
.\.venv\Scripts\python.exe -m ml.01_nasa_rul_train
.\.venv\Scripts\python.exe -m ml.02_ai4i_fault_train
```

---

## 4. 4 SCADA Sekmesi

1. **Canlı Filo İzleme (`FleetOverviewTab`):** `Başlat / Duraklat / Sıfırla` + `1x / 5x / 10x` hız kontrol barı, 4 canlı filo KPI kutusu, Motor A (`MCH-001`..`MCH-003`) ve Motor B (`MCH-004`..`MCH-006`) + dinamik harici `iot_esp32` sağlık kartları (`0–100` skor, RUL veya Arıza Riski/Sınıfı, `#1` SHAP kök nedeni, canlı SVG trend) ve sağda önem/makine filtreli canlı alarm akışı (**Alarm CSV dışa aktarma**, `SQLite Yenile`, satır-içi onaylı **Alarmları Temizle**).
2. **Makine Detay & XAI Deep Dive (`MachineDetailTab`):** Makine seçici, `GET /api/v1/telemetry/recent` + `GET /api/v1/alarms` SQLite hidrasyonu + canlı WS birleştirme, çoklu sensör canlı Recharts zaman serileri, yatay `TreeExplainer` SHAP kök neden grafiği, Türkçe bakım reçetesi kartı, **XAI & Reçete CSV dışa aktarma** ve **Makine Alarm Geçmişi CSV dışa aktarma**.
3. **What-If & Maliyet/ROI Simülatörü (`WhatIfCostTab`):** Veritabanına hiç yazmadan (`persisted: false`) Motor B (AI4I 5 sürgü + `L/M/H`) ve Motor A (NASA 6 sürgü + tam 17 kanal) interaktif sensör simülasyonu, gerçek test ön-ayarları (3 sağlık bandı) + canlı makineden kopyalama + anlık SHAP/reçete; dinamik `FN`/`FP` maliyet girdileriyle 91 noktalı (`0.05–0.95`) optimal karar eşiği ve `0.50` baz eşiğe kıyasla ROI tasarruf eğrisi.
4. **Model Laboratuvarı (`ModelLabTab`):** 4 NASA RUL modelinin (RF, XGBoost, LightGBM, PyTorch LSTM) `RMSE`/`R²`/`NASA Asimetrik Skor` kıyası, 6 AI4I ikili adayının (`class_weight`/`scale_pos_weight` vs `SMOTE`) kıyası, 5-sınıflı sınıf bazlı metrikler (`Normal`, `TWF`, `HDF`, `PWF`, `OSF`), ikili (`@0.50` vs `@0.09`) + `5×5` ısı haritalı karmaşıklık matrisleri ve global özellik önem sıralaması.

---

## 5. Backend REST & WebSocket Sözleşmesi

| Yöntem | Uç Nokta | Açıklama |
|---|---|---|
| `GET` | `/api/v1/health` (ve `/health`) | Yüklü model adları, DB durumu, aktif WS sayısı ve simülatör durumu |
| `POST` | `/api/v1/telemetry` | Donanımdan bağımsız telemetri alımı (`nasa_rul`, `ai4i_fault`, `iot_esp32`) |
| `GET` | `/api/v1/fleet` | Tüm aktif makinelerin anlık son tahmin snapshot'ı |
| `GET` | `/api/v1/telemetry/recent` | Makine bazlı filtrelenebilir son telemetri kayıtları (SQLite) |
| `GET` | `/api/v1/alarms` | Makine ve önem (`warning`/`critical`) filtreli kalıcı alarm geçmişi |
| `DELETE` | `/api/v1/alarms` | SQLite `alarms` tablosunu temizler ve WS istemcilerine `alarms_cleared` yayınlar |
| `POST` | `/api/v1/what-if` | DB/WS yan etkisiz (`persisted: false`) anlık tahmin + SHAP + bakım reçetesi |
| `POST` | `/api/v1/cost-simulation` | Dinamik `fn_cost`/`fp_cost` değerlerine göre 91 noktalı maliyet eğrisi ve ROI |
| `GET` | `/api/v1/model-metrics` | Birleşik ML model metrikleri, karmaşıklık matrisleri ve maliyet özeti |
| `POST` | `/api/v1/simulator/control` | Entegre simülatör kontrolü (`start`/`pause`/`reset`, `speed: 1\|5\|10`) |
| `GET` | `/api/v1/simulator/status` | Güncel simülatör durumu ve hız bilgisi |
| `WS` | `/ws/live` | Canlı SCADA yayını (`snapshot`, `telemetry_update`, `alarm`, `alarms_cleared`, `simulator_status`, `ping`/`pong`) |

---

## 6. Doğrulanmış Model Metrikleri

### Motor A — NASA C-MAPSS FD001 (`unit_id` bazlı %80/%20 bölme, `RUL <= 125`, 107 özellik)
| Model | Val RMSE | Val R² | Test RMSE | Test R² | Test NASA Skor | Rol |
|---|---:|---:|---:|---:|---:|---|
| **PyTorch LSTM** | **12.2035** | **0.9144** | **15.4829** | **0.8507** | **560.1** | **En İyi Genel (Canlı Tahmin)** |
| **XGBoost** | 14.8336 | 0.8736 | 17.0637 | 0.8187 | 789.0 | **En İyi Ağaç (Canlı `TreeExplainer` SHAP ~4 ms)** |
| LightGBM | 14.8360 | 0.8735 | 17.3601 | 0.8123 | 909.2 | Kıyaslama Adayı |
| Random Forest | 15.2881 | 0.8657 | 17.5020 | 0.8092 | 925.7 | Kıyaslama Adayı |

### Motor B — AI4I 2020 (Katmanlı %70 Train / %15 Val / %15 Test, 9 özellik)
| Görev | Kazanan Model | Doğrulama Metriği | Görülmemiş Test Sonucu |
|---|---|---|---|
| İkili Arıza Riski | `xgboost_weighted` (`scale_pos_weight`) | Val F1 `0.8713`, ROC-AUC `0.9913` | Test **ROC-AUC `0.9791`**, `@0.50` F1 `0.7843` / Recall `%78.4` |
| Maliyet Optimizasyonu (`FN=50K`, `FP=1.5K`) | `optimal_threshold = 0.09` | Val tasarruf **₺150.500 (`%41.9`)** | Test Recall **`%82.4`**, tasarruf **₺41.500 (`%7.3`)** |
| 5-Sınıflı Teşhis (`Normal/TWF/HDF/PWF/OSF`) | `xgboost_mc` | Val Macro-F1 `0.7886` | Test **Doğruluk `%98.13`**, Macro-F1 `0.7587`, Weighted-F1 `0.9840` |
| Canlı XAI (`TreeExplainer`) | `ai4i_tree_explainer.joblib` | — | Ortalama **~1.2–2.0 ms/çağrı** |

---

## 7. Otomatik Doğrulama Komutları

Platformun tüm katmanlarını uçtan uca doğrulamak için proje kökünden aşağıdaki komutları çalıştırabilirsiniz:

```powershell
# ML Hattı: ML artefaktları, sıfır veri sızıntısı, GPU/CPU çıkarım ve SHAP gecikme doğrulaması (6/6)
.\.venv\Scripts\python.exe -m ml.verify_ml

# Backend & API: FastAPI REST, WS /ws/live, SQLite WAL, What-If, Maliyet ve ESP32 doğrulaması (6/6)
.\.venv\Scripts\python.exe -m backend.verify_backend

# Canlı Filo Simülatörü: 6 makinelik canlı filo simülatörü, hız/duraklat/sıfırla ve harici CLI/ESP32 doğrulaması (6/6)
.\.venv\Scripts\python.exe -m simulator.verify_simulator

# Frontend: Frontend TypeScript tip denetimi ve üretim derlemesi
npm run --prefix frontend typecheck
npm run --prefix frontend build
```

### Doğrulama & Güvenlik Özeti (V2)
- **Uçtan Uca Regresyon:** `18/18 PASSED` (`ml.verify_ml` 6/6, `backend.verify_backend` 6/6, `simulator.verify_simulator` 6/6), `typecheck` ve `build` 0 hata.
- **Güvenlik Kapısı:** `npm audit` **0 zafiyet** (200 paket), 0 gizli anahtar/`.env` sızıntısı, yalnızca açık `localhost`/`127.0.0.1` CORS listesi, 0 XSS vektörü, PyTorch `weights_only=True`, SQLAlchemy parametreli ORM ve OWASP CSV-injection korumalı UTF-8 BOM dışa aktarma.
