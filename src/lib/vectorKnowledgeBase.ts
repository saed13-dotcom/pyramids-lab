import { collection, getDocs, doc, setDoc, deleteDoc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { getGeminiClient } from './gemini';

export type DocumentCategory = 
  | 'technical_spec' 
  | 'product_manual' 
  | 'firmware_protocol' 
  | 'gtm_pricing' 
  | 'qa_certification' 
  | 'architecture' 
  | 'troubleshooting';

export interface KnowledgeChunk {
  chunkId: string;
  title: string;
  content: string;
  embedding?: number[];
}

export interface KnowledgeDocument {
  id: string;
  title: string;
  titleAr?: string;
  category: DocumentCategory;
  tags: string[];
  productModel?: string;
  version?: string;
  summary: string;
  content: string;
  embedding?: number[];
  chunks?: KnowledgeChunk[];
  author?: string;
  lastUpdated: string;
  sourceUrl?: string;
  isVerified: boolean;
  status: 'indexed' | 'draft' | 'archived';
}

export interface VectorSearchResult {
  document: KnowledgeDocument;
  score: number; // 0.0 to 1.0 (Cosine similarity + keyword boost)
  matchedSnippet: string;
  matchReason: string;
  matchedChunkTitle?: string;
}

/**
 * Computes cosine similarity between two numeric vectors
 */
export function cosineSimilarity(vecA?: number[], vecB?: number[]): number {
  if (!vecA || !vecB || vecA.length === 0 || vecB.length === 0) return 0;
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(vecA.length, vecB.length);
  for (let i = 0; i < len; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Deterministic pseudo-semantic feature vector generator
 * Used as a zero-latency fallback and auxiliary lexical hash
 */
export function generateFallbackVector(text: string, dimension = 256): number[] {
  const vector = new Array(dimension).fill(0);
  const clean = text.toLowerCase().replace(/[^a-z0-9\u0600-\u06FF\s]/g, ' ');
  const words = clean.split(/\s+/).filter(w => w.length > 1);

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    let hash = 0;
    for (let c = 0; c < word.length; c++) {
      hash = (hash << 5) - hash + word.charCodeAt(c);
      hash |= 0;
    }
    const idx = Math.abs(hash) % dimension;
    vector[idx] += 1.0;

    // Sub-word character bi-grams for typo & morphological matching
    for (let c = 0; c < word.length - 1; c++) {
      const biHash = (word.charCodeAt(c) * 31 + word.charCodeAt(c + 1)) % dimension;
      vector[biHash] += 0.35;
    }
  }

  // Normalize vector to unit length
  let norm = 0;
  for (let i = 0; i < dimension; i++) norm += vector[i] * vector[i];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < dimension; i++) vector[i] /= norm;
  }
  return vector;
}

/**
 * Generates high-dimension embeddings using Gemini API (or fallback if unavailable)
 */
export async function generateEmbedding(text: string): Promise<number[]> {
  const trimmed = text.trim();
  if (!trimmed) return generateFallbackVector('');

  try {
    const ai = getGeminiClient();
    if (ai?.models?.embedContent) {
      const res = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: trimmed.slice(0, 3000),
      });

      const values = res?.embeddings?.[0]?.values || res?.embedding?.values;
      if (Array.isArray(values) && values.length > 0) {
        return values;
      }
    }
  } catch (err) {
    console.warn('Gemini embedContent API call deferred or unavailable. Utilizing deterministic high-density feature vector:', err);
  }

  // Fallback vector
  return generateFallbackVector(trimmed, 256);
}

/**
 * Splits large document text into semantic chunks with overlapping window
 */
export function chunkDocumentText(text: string, chunkSize = 600, overlap = 100): string[] {
  if (text.length <= chunkSize) return [text];
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = start + chunkSize;
    if (end < text.length) {
      // Try to break on newline or period
      const lastNewline = text.lastIndexOf('\n', end);
      if (lastNewline > start + 200) {
        end = lastNewline + 1;
      } else {
        const lastPeriod = text.lastIndexOf('. ', end);
        if (lastPeriod > start + 200) {
          end = lastPeriod + 2;
        }
      }
    }
    chunks.push(text.slice(start, end).trim());
    start = end - overlap;
    if (start >= text.length - 50) break;
  }
  return chunks.filter(c => c.length > 30);
}

/**
 * Performs Vector & Hybrid Semantic Search against knowledge base documents
 */
export async function searchKnowledgeBase(
  query: string,
  documents: KnowledgeDocument[],
  topK = 4,
  minThreshold = 0.25
): Promise<VectorSearchResult[]> {
  if (!query.trim() || documents.length === 0) return [];

  const cleanQuery = query.toLowerCase();
  const queryWords = cleanQuery.split(/\s+/).filter(w => w.length > 2);
  const queryEmbedding = await generateEmbedding(query);

  const results: VectorSearchResult[] = [];

  for (const doc of documents) {
    if (doc.status === 'archived') continue;

    let highestDocScore = 0;
    let bestSnippet = doc.summary || doc.content.slice(0, 300);
    let matchedChunkName = doc.title;
    let matchType = 'Semantic Vector Similarity';

    // 1. Check Document-Level Embedding
    if (doc.embedding && doc.embedding.length > 0) {
      const docSim = cosineSimilarity(queryEmbedding, doc.embedding);
      if (docSim > highestDocScore) {
        highestDocScore = docSim;
      }
    }

    // 2. Check Chunk-Level Embeddings for pinpoint accuracy
    if (doc.chunks && doc.chunks.length > 0) {
      for (const chunk of doc.chunks) {
        if (chunk.embedding && chunk.embedding.length > 0) {
          const chunkSim = cosineSimilarity(queryEmbedding, chunk.embedding);
          if (chunkSim > highestDocScore) {
            highestDocScore = chunkSim;
            bestSnippet = chunk.content;
            matchedChunkName = chunk.title || doc.title;
            matchType = 'Deep Chunk Vector Match';
          }
        }
      }
    } else {
      // If chunks aren't embedded yet, compare fallback vector of content snippets
      const fallbackDocVector = generateFallbackVector(doc.content);
      const fallbackSim = cosineSimilarity(generateFallbackVector(query), fallbackDocVector);
      if (fallbackSim > highestDocScore) {
        highestDocScore = fallbackSim;
      }
    }

    // 3. Hybrid Lexical & Tag Boost
    let lexicalScore = 0;
    const fullTextLower = `${doc.title} ${doc.titleAr || ''} ${doc.tags.join(' ')} ${doc.productModel || ''} ${doc.content}`.toLowerCase();
    
    // Exact phrase match bonus
    if (fullTextLower.includes(cleanQuery)) {
      lexicalScore += 0.25;
    }

    // Keyword overlap
    let matchedKeywordsCount = 0;
    for (const word of queryWords) {
      if (fullTextLower.includes(word)) {
        matchedKeywordsCount++;
      }
    }
    if (queryWords.length > 0) {
      lexicalScore += (matchedKeywordsCount / queryWords.length) * 0.20;
    }

    // Tag match bonus
    const hasTagMatch = doc.tags.some(tag => cleanQuery.includes(tag.toLowerCase()));
    if (hasTagMatch) {
      lexicalScore += 0.15;
    }

    // Combined Weighted Hybrid Score
    const finalScore = Math.min(1.0, (highestDocScore * 0.70) + (lexicalScore * 0.30));

    if (finalScore >= minThreshold) {
      // Find best snippet with context around matched keywords
      if (bestSnippet === doc.summary && queryWords.length > 0) {
        const firstMatchIndex = fullTextLower.indexOf(queryWords[0]);
        if (firstMatchIndex !== -1) {
          const snippetStart = Math.max(0, firstMatchIndex - 80);
          const snippetEnd = Math.min(doc.content.length, firstMatchIndex + 320);
          bestSnippet = '...' + doc.content.slice(snippetStart, snippetEnd) + '...';
        }
      }

      results.push({
        document: doc,
        score: Number(finalScore.toFixed(3)),
        matchedSnippet: bestSnippet,
        matchedChunkTitle: matchedChunkName,
        matchReason: `${matchType} (${Math.round(finalScore * 100)}% match)`
      });
    }
  }

  // Sort descending by relevance score
  results.sort((a, b) => b.score - a.score);
  return results.slice(0, topK);
}

/**
 * Official Smart Pyramids Co. Seed Technical Documents
 */
export const SEED_KNOWLEDGE_DOCS: KnowledgeDocument[] = [
  {
    id: 'sp-doc-sw3g-hardware',
    title: 'Smart Pyramids 3-Gang Touch Switch (SP-SW3G-W) Hardware Architecture & Pinout Spec',
    titleAr: 'المواصفات الفنية ومخطط الأرجل لمفتاح اللمس الذكي 3 خط (SP-SW3G-W)',
    category: 'technical_spec',
    tags: ['ESP32-C3', 'Touch', 'Omron Relays', 'Zero-Cross', 'AC-DC', 'Schematics', 'MOV', '3.5kV'],
    productModel: 'SP-SW3G-W',
    version: 'V2.4.1',
    summary: 'Complete engineering hardware datasheet for 3-gang Wi-Fi/BLE touch switch including ESP32-C3FH4 MCU, AC-DC PSU step-down, zero-cross snubber circuit, and 3.5kV galvanic isolation barrier.',
    content: `## Smart Pyramids 3-Gang Touch Switch (SP-SW3G-W) Hardware Specification

### 1. Main Architecture Overview
* **Microcontroller**: Espressif ESP32-C3FH4 (Single-Core 32-bit RISC-V @ 160 MHz, 4MB embedded Flash, 400KB SRAM).
* **Wireless Transceiver**: 2.4 GHz Wi-Fi 4 (802.11 b/g/n) + Bluetooth 5 (LE) with onboard PCB meander inverted-F antenna (gain +2.2 dBi).
* **Operating Voltage**: AC 90V - 250V @ 50/60 Hz (Neutral + Live required; optional No-Neutral bypass capacitor 4.7uF 400V module supported).
* **Maximum Load Capacity**: 10A total continuous resistive load (5A per individual gang, 3A inductive LED driver load).
* **Standby Power Consumption**: < 0.35W with Wi-Fi connected in power-save DTIM-3 mode.

### 2. High-Voltage Power Stage & Protection Circuit
* **AC-DC Buck Converter**: Hi-Link HLK-PM01 (Ultra-compact AC 90-250V to 5.0V DC @ 600mA regulated output).
* **Low-Dropout Voltage Regulator**: Richtek RT9193-33GB (5.0V -> 3.3V @ 300mA ultra-low noise LDO for ESP32 & touch sensor IC).
* **Surge & Transient Protection**:
  - Bourns 14D471K Metal Oxide Varistor (clamping voltage 775V @ 50A, absorbs up to 4.5kV surges).
  - Littelfuse 250V 2A Slow-Blow PPTC resettable fuse.
  - Spark-gap PCB track isolation with 4.0mm creepage clearance between AC mains and secondary DC ground.
* **Galvanic Isolation**: 3.5 kV dielectric withstand voltage certified under IEC 60669-2-1.

### 3. Relay Switching & Zero-Cross Triac Snubber
* **Relay Components**: 3x Omron G5NB-1A-E-DC5V (High capacity 5A 250VAC subminiature SPST relays).
* **Zero-Crossing Detection**: Fairchild MOC3041 Zero-Cross optoisolator synchronized with AC sine wave to switch relays strictly at 0V crossing point, eliminating contact arcing and extending relay MTBF to > 150,000 switching cycles.
* **RC Snubber**: 100 ohm 1W metal film resistor + 0.047uF 275VAC X2 safety film capacitor across each relay output to suppress inductive kickback from high-inrush LED drivers.

### 4. Capacitive Touch Subsystem & Pin Mapping
* **Touch Controller**: Holtek BS8116A-3 (16-key capacitive touch sensor with auto-environmental recalibration).
* **Communication Bus**: I2C Interface (SDA: GPIO 4, SCL: GPIO 5) with 4.7k pull-up resistors.
* **ESP32 GPIO Allocation**:
  - \`GPIO 0\`: Boot Mode / Reset Button
  - \`GPIO 2\`: Relay 1 Gate Driver (Transistor S8050)
  - \`GPIO 3\`: Relay 2 Gate Driver (Transistor S8050)
  - \`GPIO 8\`: Relay 3 Gate Driver (Transistor S8050)
  - \`GPIO 4\`: I2C SDA (BS8116 Touch IC)
  - \`GPIO 5\`: I2C SCL (BS8116 Touch IC)
  - \`GPIO 6\`: Touch Interrupt INT Pin
  - \`GPIO 7\`: WS2812B Mini RGB LED Data Line
  - \`GPIO 9\`: Zero-Cross AC Pulse Detect Interrupt (Rising Edge).`,
    lastUpdated: '2026-08-10',
    isVerified: true,
    status: 'indexed'
  },
  {
    id: 'sp-doc-relay8-din-protocol',
    title: 'Smart Pyramids 8-Channel DIN-Rail Relay Controller (SP-RL8-DIN) Protocol & Modbus RTU Register Map',
    titleAr: 'دليل بروتوكول وسجل Modbus RTU للوحة المرحلات الصناعية 8 خط (SP-RL8-DIN)',
    category: 'firmware_protocol',
    tags: ['Modbus RTU', 'RS485', 'DIN Rail', 'Omron 16A', 'STM32', 'Registers', 'Baud Rate', 'Heartbeat'],
    productModel: 'SP-RL8-DIN',
    version: 'V3.1.0',
    summary: 'Comprehensive Modbus RTU register mapping, command frame structure, RS485 half-duplex timing, and watchdog failsafe protocol for the 8-channel DIN-rail automation unit.',
    content: `## Smart Pyramids 8-Channel DIN-Rail Relay Controller (SP-RL8-DIN) Protocol Specification

### 1. Hardware Interface & RS485 Bus Parameters
* **Enclosure**: Standard 35mm DIN-Rail 6-Module flame-retardant PC/ABS housing (IP20).
* **Communication Interface**: RS485 2-wire Half-Duplex (Terminals A+, B-, GND).
* **Transceiver IC**: MAX13487EESA (Auto-Direction Control, ±15kV ESD protection, 1/4-unit load allowing up to 128 nodes on a single 1.2km bus line).
* **Default Baud Rate**: 9600 bps (Configurable: 4800, 9600, 19200, 38400, 57600, 115200 bps).
* **Frame Format**: 8 Data Bits, No Parity (None), 1 Stop Bit (8-N-1).
* **Default Slave ID**: 0x01 (Configurable from 1 to 247).

### 2. Modbus Holding Registers Map (Function Code 0x03 Read / 0x06 Single Write / 0x10 Multi Write)
| Register (Hex) | Register (Dec) | Description | Data Type | Value Range / Units |
| :--- | :--- | :--- | :--- | :--- |
| \`0x0000\` | 40001 | Relay 1 Output State | uint16 | 0 = OFF, 1 = ON |
| \`0x0001\` | 40002 | Relay 2 Output State | uint16 | 0 = OFF, 1 = ON |
| \`0x0002\` | 40003 | Relay 3 Output State | uint16 | 0 = OFF, 1 = ON |
| \`0x0003\` | 40004 | Relay 4 Output State | uint16 | 0 = OFF, 1 = ON |
| \`0x0004\` | 40005 | Relay 5 Output State | uint16 | 0 = OFF, 1 = ON |
| \`0x0005\` | 40006 | Relay 6 Output State | uint16 | 0 = OFF, 1 = ON |
| \`0x0006\` | 40007 | Relay 7 Output State | uint16 | 0 = OFF, 1 = ON |
| \`0x0007\` | 40008 | Relay 8 Output State | uint16 | 0 = OFF, 1 = ON |
| \`0x0008\` | 40009 | All Relays Bitmask | uint16 | Bit 0..7 = Relays 1..8 |
| \`0x0010\` | 40017 | Dry Contact Input 1 State | uint16 | 0 = Open, 1 = Closed (GND) |
| \`0x0017\` | 40024 | Dry Contact Input 8 State | uint16 | 0 = Open, 1 = Closed |
| \`0x0020\` | 40033 | Bus Heartbeat Ping Counter | uint16 | Auto-increments every sec |
| \`0x0021\` | 40034 | Watchdog Timeout Period | uint16 | 0..65535 ms (0 = Disabled) |
| \`0x0022\` | 40035 | Failsafe Relay State on Timeout | uint16 | Bitmask of default states |
| \`0x0030\` | 40049 | Device Modbus Slave Address | uint16 | 1 to 247 |
| \`0x0031\` | 40050 | Baud Rate Code | uint16 | 0=4800, 1=9600, 2=19200, 3=115200 |

### 3. Example Command Frames (Hex)
* **Turn ON Relay 1 (Slave 0x01)**:
  \`[01] [06] [00 00] [00 01] [48 0A]\` -> Response: \`[01] [06] [00 00] [00 01] [48 0A]\`
* **Turn OFF Relay 1 (Slave 0x01)**:
  \`[01] [06] [00 00] [00 00] [89 CA]\`
* **Read States of all 8 Relays (Slave 0x01)**:
  \`[01] [03] [00 00] [00 08] [44 0C]\`
* **Emergency Broadcast All Relays OFF (Slave 0x00)**:
  \`[00] [06] [00 08] [00 00] [C9 D8]\``,
    lastUpdated: '2026-08-12',
    isVerified: true,
    status: 'indexed'
  },
  {
    id: 'sp-doc-mmwave24-sensor',
    title: 'Smart Pyramids 24GHz mmWave Human Presence Radar (SP-MMW24) Engineering & Calibration Manual',
    titleAr: 'دليل المعايرة وضبط الحساسية لرادار التواجد البشري 24GHz ميكروويف (SP-MMW24)',
    category: 'product_manual',
    tags: ['mmWave', '24GHz Radar', 'Presence Sensor', 'PIR', 'Lux Sensor', 'FMCW', 'Calibration', 'Ghosting'],
    productModel: 'SP-MMW24',
    version: 'V2.2.0',
    summary: 'Detailed tuning guide for 24GHz FMCW micro-radar sensor. Explains distance gating, micro-vibration breathing detection, ceiling mount geometry, and anti-ghosting filtering.',
    content: `## Smart Pyramids 24GHz mmWave Human Presence Radar (SP-MMW24) Calibration Guide

### 1. Working Principle & Detection Modes
* **Sensor Core**: 24.00 - 24.25 GHz FMCW (Frequency Modulated Continuous Wave) radar transceiver with dual-channel RX array.
* **Micro-Motion Detection**: Accurately detects subtle chest displacement from respiration (0.2mm displacement) within 4.5 meters.
* **Macro-Motion Detection**: Detects walking, running, and hand gestures up to 8.0 meters.
* **Field of View (FOV)**: 120° Horizontal × 100° Vertical beam angle.
* **Integrated Ambient Light**: Vishay VEML7700 digital ambient light sensor with 0 to 120,000 Lux range for daylight-harvesting automation.

### 2. Distance Gating & Sensitivity Gates (Gates 0 to 8)
Each gate represents a 0.75m distance slice from the sensor face:
* **Gate 0 (0.0m - 0.75m)**: Near-field proximity threshold.
* **Gate 1 (0.75m - 1.50m)**: Workstation / desk zone.
* **Gate 2 (1.50m - 2.25m)**: Bed / sofa seating zone.
* **Gate 3 (2.25m - 3.00m)**: Mid-room area.
* **Gate 4 to 8 (3.00m - 6.50m)**: Far-room entryway zone.

### 3. Anti-Ghosting & Environmental Filtering
To prevent false triggers from rotating ceiling fans, fluttering curtains, or AC airflow:
1. **Target Energy Threshold**: Increase stationary sensitivity threshold from default 35 to 55 in rooms with heavy HVAC vibrations.
2. **Hold Time Delay**: Configure presence-to-absence delay from default 15s to 30s in bedrooms to avoid premature lights-out during deep sleep.
3. **PIR Multi-Sensor Fusion Mode**: Enable \`FusionMode = 1\` where initial presence requires PIR trigger, and subsequent continuous presence maintenance is sustained by the mmWave radar.`,
    lastUpdated: '2026-08-05',
    isVerified: true,
    status: 'indexed'
  },
  {
    id: 'sp-doc-aqm-ndir-specs',
    title: 'Smart Pyramids Air Quality Node (SP-AQM-NDIR) Sensor Datasheet & Auto-Calibration Protocol',
    titleAr: 'ورقة البيانات ومعايرة الحساسات لعقدة قياس جودة الهواء المتكاملة (SP-AQM-NDIR)',
    category: 'technical_spec',
    tags: ['Air Quality', 'NDIR CO2', 'PM2.5', 'Sensirion', 'SHT31', 'VOC', 'Calibration', 'RS485'],
    productModel: 'SP-AQM-NDIR',
    version: 'V1.9.0',
    summary: 'Technical parameters for Sensirion SCD40 NDIR CO2 sensor, Plantower laser scattering PM2.5, VOC index, temperature/humidity sensor, and automatic baseline calibration (ABC) logic.',
    content: `## Smart Pyramids Air Quality Node (SP-AQM-NDIR) Datasheet

### 1. Sensor Instrumentation & Ranges
* **CO2 Sensor**: Sensirion SCD40 Photoacoustic NDIR
  - Measurement Range: 400 ppm to 5000 ppm.
  - Accuracy: ±(40 ppm + 5% of reading) from 400 to 2000 ppm.
  - Response Time (\`tau_63%\`): 60 seconds.
* **Particulate Matter (PM1.0, PM2.5, PM10)**: Laser Scattering Dust Sensor (PMS7003)
  - Measurement Range: 0 to 1000 ug/m³.
  - Particle Size Resolution: 0.3 um minimum diameter.
  - Accuracy: ±10 ug/m³ (@ 0 - 100 ug/m³) or ±10% (@ 100 - 1000 ug/m³).
* **Temperature & Relative Humidity**: Sensirion SHT31
  - Temp Range: -40°C to +85°C (Accuracy: ±0.2°C).
  - Humidity Range: 0% to 100% RH (Accuracy: ±1.5% RH).
* **Total Volatile Organic Compounds (TVOC)**: Sensirion SGP40 Multi-Pixel Gas Sensor with MOX gas index.

### 2. Auto Baseline Calibration (ABC Algorithm)
* **Principle**: The sensor tracks the lowest CO2 concentration recorded over a sliding 7-day window. Assuming the room is ventilated to outdoor fresh air (≈ 400 - 420 ppm) at least once during the week, the lowest point is calibrated as the 400 ppm baseline.
* **Industrial / 24/7 Facility Override**: In spaces occupied 24/7 (such as command centers or hospitals), ABC must be disabled, and Forced Recalibration with known 400ppm reference air should be triggered every 6 months via Modbus holding register \`40060 = 0x0001\`.`,
    lastUpdated: '2026-08-01',
    isVerified: true,
    status: 'indexed'
  },
  {
    id: 'sp-doc-ota-failsafe-arch',
    title: 'Smart Pyramids Firmware OTA Update & Fail-Safe Bootloader Architecture',
    titleAr: 'معمارية التحديث الهوائي (OTA) وإقلاع النظام الآمن ضد الانهيار للأجهزة الذكية',
    category: 'architecture',
    tags: ['OTA', 'Firmware', 'Bootloader', 'Rollback', 'Watchdog', 'Dual Partition', 'ECDSA', 'ESP-IDF'],
    productModel: 'Universal ESP32 Firmware',
    version: 'V4.0.2',
    summary: 'System architecture specification detailing A/B dual partition switching, anti-rollback watchdog timer, cryptographic signature verification (ECDSA secp256r1), and disaster recovery.',
    content: `## Smart Pyramids Dual-Partition OTA & Disaster Recovery Specification

### 1. Flash Partition Table Layout (4MB SPI Flash)
\`\`\`
# Name,   Type, SubType, Offset,   Size,     Flags
nvs,      data, nvs,     0x9000,   0x6000,
otadata,  data, ota,     0xf000,   0x2000,
phy_init, data, phy,     0x11000,  0x1000,
factory,  app,  factory, 0x20000,  0x180000,
ota_0,    app,  ota_0,   0x1A0000, 0x120000,
ota_1,    app,  ota_1,   0x2C0000, 0x120000,
storage,  data, spiffs,  0x3E0000, 0x20000,
\`\`\`

### 2. Autonomous Anti-Brick Rollback Mechanism
1. The OTA agent downloads new firmware into the inactive partition (\`ota_1\` while currently running \`ota_0\`).
2. Computes SHA-256 digest and verifies ECDSA signature against Smart Pyramids Root Public Key embedded in ROM.
3. Sets \`esp_ota_set_boot_partition(ota_1)\` and marks state as \`ESP_OTA_IMG_NEW\`.
4. Upon reboot, a 60-second hardware watchdog is armed.
5. If the new firmware establishes Wi-Fi, passes self-tests, and verifies cloud connection, it executes \`esp_ota_mark_app_valid_cancel_rollback()\`.
6. If a crash loop, panic, or watchdog reset occurs before validation, the bootloader automatically reverts boot order back to the previous stable partition (\`ota_0\`).`,
    lastUpdated: '2026-08-11',
    isVerified: true,
    status: 'indexed'
  },
  {
    id: 'sp-doc-b2b-pricing-policy',
    title: 'Smart Pyramids Commercial B2B Pricing, MOQ & Volume Discount Matrix (2026)',
    titleAr: 'سياسة التسعير التجاري للشركات والمطورين والحد الأدنى للطلبات والضمان (2026)',
    category: 'gtm_pricing',
    tags: ['B2B Pricing', 'MOQ', 'Wholesale', 'Contractors', 'Warranty', 'Discounts', 'EGP', 'Margins'],
    productModel: 'All Products Commercial Line',
    version: 'V2026.2',
    summary: 'Executive B2B pricing schedule, wholesale discounts for master contractors and real estate developers, minimum order quantities (MOQ), and 3-year replacement warranty terms.',
    content: `## Smart Pyramids Co. Commercial B2B Pricing & Volume Policy (2026)

### 1. Wholesale Tier Matrix (USD & EGP @ 50.0 Rate)
* **Tier 1 (Pilot / Sample Batch: 50 - 499 Units)**:
  - Smart Switch 3G: $14.90 USD (745 EGP)
  - DIN-Rail Relay 8CH: $34.50 USD (1,725 EGP)
  - mmWave Presence Radar: $18.50 USD (925 EGP)
  - Margin: 20% Gross
* **Tier 2 (Contractor Tier: 500 - 1,999 Units)**:
  - Smart Switch 3G: $13.80 USD (690 EGP)
  - DIN-Rail Relay 8CH: $31.80 USD (1,590 EGP)
  - mmWave Presence Radar: $16.90 USD (845 EGP)
  - Margin: 25% Gross
* **Tier 3 (Developer Tier: 2,000 - 4,999 Units)**:
  - Smart Switch 3G: $12.90 USD (645 EGP)
  - DIN-Rail Relay 8CH: $29.50 USD (1,475 EGP)
  - mmWave Presence Radar: $15.50 USD (775 EGP)
  - Margin: 28% Gross
* **Tier 4 (Mega Project: 5,000+ Units)**:
  - Smart Switch 3G: $11.75 USD (587 EGP)
  - DIN-Rail Relay 8CH: $26.90 USD (1,345 EGP)
  - mmWave Presence Radar: $14.20 USD (710 EGP)
  - Margin: 32% Gross

### 2. SLA & Warranty Terms
* **3-Year Immediate On-Site Replacement Warranty**: Defective units are swapped on-site within 24 hours in Greater Cairo, Giza, and New Administrative Capital.
* **Firmware Update Guarantee**: 5 years of security patches and protocol updates.`,
    lastUpdated: '2026-08-14',
    isVerified: true,
    status: 'indexed'
  },
  {
    id: 'sp-doc-gate-certifications',
    title: 'Hardware Gate Certification Standards: EVT -> DVT -> PVT -> Mass Production Matrix',
    titleAr: 'معايير واختبارات الجودة ومصفوفة اعتمادات البوابات الهندسية (EVT / DVT / PVT)',
    category: 'qa_certification',
    tags: ['EVT', 'DVT', 'PVT', 'Certification', 'EMC', 'CE', 'RoHS', 'Thermal Chamber', 'Drop Test'],
    productModel: 'All Hardware Lines',
    version: 'V2.1.0',
    summary: 'Quality assurance gate criteria for smart devices moving through Engineering, Design, and Production Validation Tests, including thermal stress, surge immunity, and ICT bed-of-nails.',
    content: `## Smart Pyramids Hardware Reliability & Gate Certification Standards

### 1. EVT (Engineering Validation Test) - Target: 50 Units
* Verification of circuit functionality, power rail ripple (< 50mVpp @ 3.3V full load).
* Thermal imaging under 100% continuous resistive load (Max PCB temp <= 62°C @ 25°C ambient).
* Antenna return loss ($S_{11}$) < -10 dB across 2400-2483.5 MHz.

### 2. DVT (Design Validation Test) - Target: 200 Units
* **Thermal Shock Chamber**: -20°C to +75°C, 95% Relative Humidity, 168 hours continuous operation.
* **Surge Immunity (IEC 61000-4-5)**: ±2 kV line-to-line, ±4 kV line-to-earth without reboot or component degradation.
* **Electrostatic Discharge (ESD IEC 61000-4-2)**: ±8 kV Contact Discharge, ±15 kV Air Discharge on touch glass faceplate.
* **Drop Test**: 1.2 meters on polished concrete, 6 orientations.

### 3. PVT (Production Validation Test) - Target: 1,000 Units
* Automated In-Circuit Test (ICT) bed-of-nails test fixture for 100% of PCBA panels.
* Automated Optical Inspection (AOI) for 0402 SMD passive placement and solder paste fillet.
* First Pass Yield (FPY) target >= 98.5%.`,
    lastUpdated: '2026-08-08',
    isVerified: true,
    status: 'indexed'
  },
  {
    id: 'sp-doc-ir360-specs',
    title: 'Smart IR Blaster 360° USB-C (SP-IR360) Code Learning & Remote Protocol Guide',
    titleAr: 'دليل مرسل ومستقبل الأشعة تحت الحمراء 360 درجة وبروتوكول تعلم أكواد الريموت (SP-IR360)',
    category: 'product_manual',
    tags: ['IR Blaster', '360 Degree', 'NEC', 'RC5', 'AC Codes', 'USB-C', 'Carrier 38kHz', 'Database'],
    productModel: 'SP-IR360',
    version: 'V1.5.0',
    summary: 'Hardware specifications for hemispherical 7-diode 940nm IR array, 38kHz carrier signal decoding, universal HVAC/TV remote database storage, and local offline macro replay.',
    content: `## Smart Pyramids Smart IR Blaster 360° (SP-IR360) Guide

### 1. Optical & Emitter Hardware
* **Emitter Array**: 7x High-Power Infrared Transmitting Diodes (940nm wavelength) positioned in a circular dome at 51.4° radial increments + 1 top-firing diode for 360° room saturation up to 12 meters.
* **Receiver**: Vishay TSOP38238 38kHz modulated infrared photo-module with active optical daylight bandpass filter.
* **Power Interface**: USB Type-C (5V @ 500mA input).

### 2. Supported IR Protocols & Code Learning
* **Standard Modulation Formats**: NEC, RC5, RC6, Sony SIRC (12/15/20 bit), Panasonic, Sharp, and Raw Pulse-Distance timing.
* **HVAC Air Conditioning Multi-Byte Commands**: Automatically parses and structures 128-bit AC state packets (Temperature, Fan Speed, Swing, Mode) from Gree, Carrier, LG, Daikin, and Samsung.
* **Local Flash Storage**: Caches up to 250 learned remote profiles in onboard non-volatile flash, enabling offline scene execution without internet connection.`,
    lastUpdated: '2026-08-06',
    isVerified: true,
    status: 'indexed'
  }
];

/**
 * Loads all knowledge base documents from Firestore (with fallback to seed docs)
 */
export async function fetchKnowledgeDocsFromFirestore(): Promise<KnowledgeDocument[]> {
  try {
    const colRef = collection(db, 'knowledge_base');
    const snapshot = await getDocs(colRef);
    if (!snapshot.empty) {
      const list: KnowledgeDocument[] = [];
      snapshot.forEach(docSnap => {
        list.push({ id: docSnap.id, ...(docSnap.data() as any) });
      });
      return list;
    }
  } catch (err) {
    console.warn('Error fetching knowledge_base from Firestore. Falling back to built-in seed dataset:', err);
  }

  // Fallback / Initial default
  return SEED_KNOWLEDGE_DOCS;
}

/**
 * Saves or updates a knowledge document in Firestore with auto-generated embeddings
 */
export async function saveKnowledgeDocToFirestore(docData: KnowledgeDocument): Promise<KnowledgeDocument> {
  // Generate document-level embedding
  const docEmbedding = await generateEmbedding(`${docData.title} ${docData.tags.join(' ')} ${docData.summary} ${docData.content.slice(0, 1000)}`);
  
  // Generate chunks and chunk embeddings
  const rawChunks = chunkDocumentText(docData.content, 600, 100);
  const chunks: KnowledgeChunk[] = [];
  
  for (let i = 0; i < rawChunks.length; i++) {
    const chunkContent = rawChunks[i];
    const chunkEmb = await generateEmbedding(chunkContent);
    chunks.push({
      chunkId: `${docData.id}_chunk_${i}`,
      title: `${docData.title} (Part ${i + 1})`,
      content: chunkContent,
      embedding: chunkEmb
    });
  }

  const completeDoc: KnowledgeDocument = {
    ...docData,
    embedding: docEmbedding,
    chunks,
    lastUpdated: new Date().toISOString().split('T')[0],
    status: 'indexed'
  };

  try {
    const docRef = doc(db, 'knowledge_base', completeDoc.id);
    await setDoc(docRef, completeDoc);
  } catch (err) {
    console.error('Failed to write knowledge doc to Firestore:', err);
    throw err;
  }

  return completeDoc;
}

/**
 * Deletes a knowledge document from Firestore
 */
export async function deleteKnowledgeDocFromFirestore(id: string): Promise<void> {
  try {
    const docRef = doc(db, 'knowledge_base', id);
    await deleteDoc(docRef);
  } catch (err) {
    console.error('Failed to delete knowledge doc from Firestore:', err);
    throw err;
  }
}

/**
 * Uploads a technical PDF or text file, extracts content, creates chunks, computes vector embeddings, and indexes in Firestore
 */
export async function uploadAndIndexTechnicalFile(
  file: File,
  metadata?: {
    category?: DocumentCategory;
    productModel?: string;
    version?: string;
    tags?: string[];
    titleOverride?: string;
    titleAr?: string;
  }
): Promise<KnowledgeDocument> {
  const isPdf = file.type.includes('pdf') || file.name.toLowerCase().endsWith('.pdf');
  
  // Read file as base64 DataURL or text
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  try {
    const res = await fetch('/api/knowledge/parse-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: file.name,
        fileType: file.type,
        dataUrl,
        category: metadata?.category || 'technical_spec',
        productModel: metadata?.productModel || '',
        version: metadata?.version || 'V1.0',
        tags: metadata?.tags || ['uploaded-doc'],
        titleOverride: metadata?.titleOverride,
        titleAr: metadata?.titleAr
      })
    });

    if (res.ok) {
      const data = await res.json();
      if (data.document) {
        // Also ensure client-side Firestore has the latest cache
        try {
          const docRef = doc(db, 'knowledge_base', data.document.id);
          await setDoc(docRef, data.document);
        } catch (e) {
          // ignore if already written by server
        }
        return data.document;
      }
    } else {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Server returned ${res.status}`);
    }
  } catch (err: any) {
    console.warn('Backend parse-upload error, attempting client-side fallback parsing:', err);
  }

  // Client-side fallback for text/markdown files if server endpoint is unreachable
  if (!isPdf) {
    const textContent = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsText(file);
    });

    const cleanTitle = metadata?.titleOverride || file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
    const fallbackDoc: KnowledgeDocument = {
      id: `sp-doc-${Date.now()}`,
      title: cleanTitle,
      titleAr: metadata?.titleAr || '',
      category: metadata?.category || 'technical_spec',
      tags: metadata?.tags || ['smart-pyramids', 'uploaded'],
      productModel: metadata?.productModel || 'General',
      version: metadata?.version || 'V1.0',
      summary: textContent.slice(0, 250).replace(/[\n\r]+/g, ' ') + '...',
      content: textContent,
      lastUpdated: new Date().toISOString().split('T')[0],
      isVerified: true,
      status: 'indexed'
    };

    return await saveKnowledgeDocToFirestore(fallbackDoc);
  }

  throw new Error('Failed to parse and index PDF file. Please ensure the file is valid and readable.');
}

/**
 * Seeds all initial Smart Pyramids technical specs and manuals to Firestore
 */
export async function seedInitialKnowledgeDocsToFirestore(): Promise<number> {
  let count = 0;
  for (const item of SEED_KNOWLEDGE_DOCS) {
    try {
      await saveKnowledgeDocToFirestore(item);
      count++;
    } catch (err) {
      console.error(`Failed seeding doc ${item.id}:`, err);
    }
  }
  return count;
}


