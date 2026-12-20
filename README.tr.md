# Kestirimci Bakım SCADA Platformu

[![CI](https://github.com/MahmudGURPINAR/predictive-maintenance-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/MahmudGURPINAR/predictive-maintenance-platform/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB.svg)](requirements.txt)
[![React 18 / TypeScript](https://img.shields.io/badge/React-18%20%7C%20TypeScript-61DAFB.svg)](frontend/package.json)

> **[English Documentation](README.md)**

Çift makine öğrenmesi motorunu — **NASA C-MAPSS FD001** Kalan Faydalı Ömür (RUL) tahmini ve **AI4I 2020** maliyet duyarlı çok sınıflı arıza teşhisi — gerçek zamanlı SHAP açıklanabilirliği, eyleme dönük bakım reçeteleri ve canlı WebSocket telemetrisiyle birleştiren uçtan uca endüstriyel kestirimci bakım SCADA platformu. Sıkı eğitim/doğrulama/test izolasyonu, veritabanına yazmayan What-If simülasyonu ve donanım bağımsız `iot_esp32` veri alımı prensipleriyle tasarlanmıştır.

---

## Canlı Arayüz Önizlemesi

### 1. Canlı Filo Monitörü ve Alarm Akışı
6 makinelik gerçek zamanlı SCADA filo takibi (`MCH-001`..`MCH-006`), sağlık KPI kartları, canlı simülatör kontrolleri (`1x`/`5x`/`10x`), satır içi temizleme destekli kalıcı SQLite alarm akışı ve CSV dışa aktarma.

![Canlı Filo Monitörü ve Alarm Akışı](docs/images/fleet-monitor.png)

### 2. Makine Detayı, Sensör Trendleri, SHAP XAI ve Bakım Reçetesi
Makine bazlı çoklu sensör trend grafikleri, canlı `TreeExplainer` SHAP kök neden analizi ve tespit edilen arıza sınıfına veya baskın sensör ailesine özel Türkçe bakım reçetesi kartları.

![Makine Detayı, Sensör Trendleri, SHAP XAI ve Bakım Reçetesi](docs/images/machine-xai.png)

### 3. Kalıcı Olmayan What-If Simülatörü ve Dinamik Maliyet/ROI Eğrisi
Veritabanını veya canlı filo durumunu değiştirmeden anlık çift motor tahmini ve SHAP katkısı üreten etkileşimli sensör kaydırıcıları ile 91 noktalı dinamik FN/FP maliyet-eşik optimizasyonu.

![Kalıcı Olmayan What-If Simülatörü ve Dinamik Maliyet/ROI Eğrisi](docs/images/whatif-roi.png)

### 4. Model Laboratuvarı
NASA RUL regresyon modelleri, AI4I dengesiz ikili sınıflandırma adayları (ağırlıklandırma ve SMOTE), 5 sınıflı arıza teşhisi metrikleri ve karmaşıklık matrislerinin karşılaştırmalı görünümü.

![Model Laboratuvarı Karşılaştırma ve Karmaşıklık Matrisleri](docs/images/model-lab.png)

---

## Sistem Tasarımı

```mermaid
flowchart LR
    SIM["Görülmemiş Test Tekrar Filosu (MCH-001..MCH-006)"] --> API["FastAPI REST ve WebSocket (/ws/live)"]
    ESP["Donanım Bağımsız IoT / ESP32 (iot_esp32)"] --> API

    API --> ROUTE["Otomatik Yönlendirmeli Karar Motoru"]
    ROUTE --> MOTORA["Motor A: NASA C-MAPSS RUL (PyTorch LSTM + XGBoost TreeExplainer)"]
    ROUTE --> MOTORB["Motor B: AI4I 2020 Arıza Teşhisi (Ağırlıklı İkili + 5 Sınıflı XGBoost + TreeExplainer)"]

    MOTORA --> API
    MOTORB --> API

    API --> DB["SQLite WAL Kalıcı Depolama (Telemetri ve Alarmlar)"]
    API --> UI["React SCADA Arayüzü (Vite + Tailwind + Recharts)"]
```

---

## Temel Yetenekler ve Doğrulanmış Karşılaştırma Sonuçları

### Motor A — NASA C-MAPSS FD001 Kalan Faydalı Ömür (RUL) Tahmini
- **Sızıntısız doğrulama protokolü:** Sıkı 80/20 `unit_id` ayrımı (80 eğitim / 20 doğrulama motoru), kırpılmış hedef `RUL <= 125`, yalnızca eğitim verisine uygulanan sabit sütun eleme ve `StandardScaler`, 107 kayan pencere/trend özniteliği, `seq_len = 20`, 100 görülmemiş test motoru üzerinde değerlendirme.
- **Canlı çıkarım:** RUL tahminlerini PyTorch LSTM üretirken başlangıçta bellekte kurulan XGBoost `TreeExplainer` en etkili 5 SHAP kök nedenini `<5 ms/çağrı` süresinde hesaplar.

| Model | Rol | Doğrulama RMSE | Doğrulama R² | Test RMSE | Test R² | Test MAE | NASA Skoru |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **PyTorch LSTM** | Canlı RUL tahmincisi | **12.20** | **0.9144** | **15.48** | **0.8507** | **10.77** | **560.1** |
| **XGBoost** | Canlı `TreeExplainer` SHAP | 14.83 | 0.8736 | 17.06 | 0.8187 | 12.39 | 789.0 |
| LightGBM | Karşılaştırma | 14.84 | 0.8735 | 17.36 | 0.8123 | 12.42 | 909.2 |
| Random Forest | Karşılaştırma | 15.29 | 0.8657 | 17.50 | 0.8092 | 12.23 | 925.7 |

### Motor B — AI4I 2020 Arıza Teşhisi ve Maliyet Optimizasyonu
- **Sızıntısız doğrulama protokolü:** Katmanlı 70/15/15 ayrımı (`7.000` eğitim / `1.500` doğrulama / `1.500` görülmemiş test), 9 fizik tabanlı öznitelik (`temp_diff`, `mech_power`, `wear_torque` dahil) ve yaklaşık `1–2 ms/çağrı` canlı `TreeExplainer` SHAP gecikmesi.
- **İkili dengesiz veri karşılaştırması (6 aday — RF, XGBoost, LightGBM × sınıf ağırlıklandırma ve SMOTE):**
  - Kazanan: **`XGBoost (scale_pos_weight)`** — Doğrulama F1 `0.8713`, Doğrulama ROC-AUC `0.9913` | Görülmemiş Test ROC-AUC `0.9791`, PR-AUC `0.8175`, `@0.50` F1 `0.7843` / Recall `%78.4` (`FN = 11`, `FP = 11`).
- **Maliyet duyarlı eşik optimizasyonu (`FN = 50.000`, `FP = 1.500`, 91 eşik noktası `0.05..0.95`):**
  - Optimal eşik **`0.09`**, doğrulama maliyetini `359.000` seviyesinden `208.500` seviyesine indirir (**`%41.9` tasarruf**).
  - Görülmemiş test verisinde Recall değerini **`%78.4` -> `%82.4`** seviyesine yükseltir (`FN: 11 -> 9`) ve toplam maliyeti `566.500` seviyesinden `525.000` seviyesine düşürür (**`%7.3` tasarruf**).
- **5 sınıflı arıza teşhisi (`Normal`, `TWF`, `HDF`, `PWF`, `OSF`):**
  - Kazanan: **`XGBoost (5-Class)`** — Doğrulama Macro-F1 `0.7886` | Görülmemiş Test Doğruluğu `%98.13`, Macro-F1 `0.7587`, Weighted-F1 `0.9840` (`OSF` F1 `1.00`, `HDF` `0.91`, `PWF` `0.89`; `TWF` sınıfında yalnızca 7 nadir test örneği bulunmaktadır).

### Platform ve Ürün Özellikleri
- **6 Makinelik Görülmemiş Test Filosu ve `iot_esp32` Otomatik Yönlendirme:** Görülmemiş NASA (`MCH-001`..`MCH-003`) ve AI4I (`MCH-004`..`MCH-006`) profillerini oynatır; harici `iot_esp32` paketlerini gelen sensör anahtarlarına göre otomatik olarak Motor A veya Motor B'ye yönlendirir.
- **Kalıcı Olmayan What-If ve Dinamik ROI:** Veritabanı ve canlı filo durumuna dokunmadan sensör senaryoları deneyin, 91 eşik üzerinde FN/FP maliyet eğrisini anlık olarak yeniden hesaplayın.
- **Operasyonel SCADA Deneyimi:** Durum geçişine dayalı anti-spam SQLite WAL alarm kaydı, WebSocket senkronizasyonlu satır içi alarm temizleme, CSV dışa aktarma (UTF-8 BOM ve CSV enjeksiyon korumalı) ve koyu/açık tema desteği.

---

## Hızlı Başlangıç

### Seçenek 1: Docker Compose (Önerilen)

```bash
docker compose up --build
```

- **SCADA Arayüzü:** `http://localhost:5173`
- **Backend API ve Swagger Dokümantasyonu:** `http://localhost:8000/docs`

### Seçenek 2: Yerel Kurulum (Linux / macOS / Windows)

1. **Python sanal ortamı oluşturun ve bağımlılıkları kurun (CPU PyTorch):**

   ```bash
   python -m venv .venv
   # Linux / macOS:
   source .venv/bin/activate
   # Windows (PowerShell):
   # .venv\Scripts\Activate.ps1

   pip install --index-url https://download.pytorch.org/whl/cpu "torch>=2.14.1"
   pip install --extra-index-url https://download.pytorch.org/whl/cpu -r requirements.txt
   ```

2. **FastAPI sunucusunu başlatın:**

   ```bash
   uvicorn backend.main:app --host 127.0.0.1 --port 8000
   ```

3. **React arayüzünü başlatın (ikinci bir terminalde):**

   ```bash
   cd frontend
   npm ci
   npm run dev
   ```

4. **İsteğe bağlı — Harici CLI / ESP32 akış istemcisini çalıştırın:**

   ```bash
   python -m simulator.replay_stream --speed 5 --source-mode iot_esp32
   ```

*Windows kısayolu:* Yerel Windows ortamında tek tıkla başlatma için isteğe bağlı `Baslat.bat` betiği de sunulmuştur.

---

## Veri Setleri ve Eğitimi Yeniden Çalıştırma (`data/raw/`)

Eğitilmiş model dosyaları (`ml/models/`), değerlendirme raporları (`ml/reports/`) ve görülmemiş test tekrar profilleri (`data/processed/`) depoda hazır olarak yer aldığından platform ek indirme gerekmeden doğrudan çalışır. Ham veri setleri `.gitignore` ile hariç tutulmuştur ve yalnızca modelleri sıfırdan yeniden eğitmek istediğinizde gereklidir.

1. **NASA C-MAPSS FD001**
   - Kaynaklar: [NASA Data Repository](https://data.nasa.gov/dataset/cmapss-jet-engine-simulated-data) | [Kaggle Yedeği](https://www.kaggle.com/datasets/behrad3d/nasa-cmaps)
   - `data/raw/` klasörüne yerleştirilecek dosyalar: `train_FD001.txt`, `test_FD001.txt`, `RUL_FD001.txt`

2. **UCI AI4I 2020 Predictive Maintenance Veri Seti**
   - Kaynak: [UCI Machine Learning Repository](https://archive.ics.uci.edu/dataset/601/ai4i+2020+predictive+maintenance+dataset)
   - `data/raw/` klasörüne yerleştirilecek dosya: `ai4i2020.csv`

3. **Eğitim hatlarını yeniden çalıştırma:**

   ```bash
   python -m ml.01_nasa_rul_train
   python -m ml.02_ai4i_fault_train
   ```

---

## REST API ve WebSocket Referansı

| Metot | Uç Nokta | Açıklama |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Servis durumu, yüklü modeller, veritabanı bağlantısı ve aktif WebSocket sayısı (`/health` yolunda da sunulur) |
| `POST` | `/api/v1/telemetry` | Telemetri alımı (`nasa_rul`, `ai4i_fault` veya `iot_esp32`), tahmin + SHAP + reçete üretimi, kayıt ve canlı yayın |
| `GET` | `/api/v1/fleet` | Tüm aktif makinelerin bellek içi en güncel tahmin özeti |
| `GET` | `/api/v1/telemetry/recent` | Kaydedilmiş son telemetri kayıtlarını sorgulama (`machine_id`, `limit`) |
| `GET` | `/api/v1/alarms` | Kalıcı durum geçişi alarmlarını sorgulama (`machine_id`, `severity`, `limit`, `offset`) |
| `DELETE` | `/api/v1/alarms` | Tüm kalıcı alarmları temizleme ve bağlı istemcilere `alarms_cleared` olayı yayınlama |
| `POST` | `/api/v1/what-if` | Veritabanına yazmayan tek noktalı What-If tahmini, SHAP katkısı ve bakım reçetesi |
| `POST` | `/api/v1/cost-simulation` | 91 noktalı FN/FP maliyet eğrisini ve optimal eşiği dinamik olarak yeniden hesaplama |
| `GET` | `/api/v1/model-metrics` | Çevrimdışı karşılaştırma metrikleri, öznitelik önemleri, maliyet eğrisi ve karmaşıklık matrisleri |
| `POST` | `/api/v1/simulator/control` | Entegre filo simülatörünü yönetme (`start`, `pause`, `reset`, hız `1`/`5`/`10`) |
| `GET` | `/api/v1/simulator/status` | Mevcut simülatör durumunu, hızını ve bağlı denetleyici bilgisini döndürme |
| `WS` | `/ws/live` | Canlı SCADA akışı: başlangıç `snapshot`, `ping`/`pong`, `telemetry_update`, `alarm`, `simulator_status`, `alarms_cleared` |

---

## Test ve Geliştirme

Python test paketini çalıştırın (ML artifaktları, veri sızıntısı kontrolleri, FastAPI/WebSocket/SQLite WAL sözleşmeleri ve simülatör doğrulaması):

```bash
pip install -r requirements-dev.txt
pytest -v
```

Frontend tip kontrolünü ve üretim derlemesini çalıştırın:

```bash
cd frontend
npm run typecheck
npm run build
```

---

## Lisans

Bu proje **MIT Lisansı** altında lisanslanmıştır — ayrıntılar için [LICENSE](LICENSE) dosyasına bakın.
