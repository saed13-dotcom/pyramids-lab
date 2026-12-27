export type QcStatus = 'Pending' | 'PASS' | 'FAIL' | 'BLOCKED';
export type QcUnitGateStatus = 'Pending' | 'PASS' | 'FAIL';
export type QcSuiteId = 'switch_hw' | 'switch_fw' | 'home_core';

export interface DvtTestItem {
  id: string;
  suite: QcSuiteId;
  priority: 'P0' | 'P1' | 'P2';
  subsystem: string;
  name: string;
  procedure: string;
  passCriteria: string;
  tools: string;
  defaultOwner: string;
  notesHint?: string;
}

export interface DvtTestResultEntry {
  status: QcStatus;
  measuredValue?: string;
  notes?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface PilotUnitDef {
  unitCode: string;
  sku: 'SPX Smart Switch' | 'SPX Home' | 'SPX Core';
  variant: string;
  defaultUplink: 'Wi-Fi' | 'Ethernet';
}

export interface PilotUnitRecord {
  factoryId?: string;
  uplink?: 'Wi-Fi' | 'Ethernet';
  pcbPower?: QcUnitGateStatus;
  rtcTouch?: QcUnitGateStatus;
  relaysInputs?: QcUnitGateStatus;
  networkClaim?: QcUnitGateStatus;
  burnIn?: QcUnitGateStatus;
  notes?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export const DVT_SUITES: Array<{ id: QcSuiteId; label: string; shortLabel: string }> = [
  { id: 'switch_hw', label: 'Smart Switch HW (P0)', shortLabel: 'Switch HW' },
  { id: 'switch_fw', label: 'Smart Switch FW & OTA', shortLabel: 'Switch FW' },
  { id: 'home_core', label: 'SPX Home & Core (DVT)', shortLabel: 'Home & Core' },
];

export const DVT_TEST_CATALOG: DvtTestItem[] = [
  // Smart Switch - Hardware (10 tests)
  {
    id: 'SW-HW-01',
    suite: 'switch_hw',
    priority: 'P0',
    subsystem: 'PCB & Power Leakage',
    name: 'Bare & Post-Assembly 3.3V–GND Resistance',
    procedure:
      '1) Measure resistance between 3.3V and GND on bare fresh PCB.\n2) Re-measure after soldering power stage, after caps (10uF/1uF/100nF), and after ESP32.',
    passCriteria: 'No 140Ω leakage; resistance stays high (> 10 kΩ) at every stage before & after ESP32.',
    tools: 'Multimeter (Avometer)',
    defaultOwner: 'Kareem Sawyy',
    notesHint: 'Directly isolates Dec 15-16 140Ω fault',
  },
  {
    id: 'SW-HW-02',
    suite: 'switch_hw',
    priority: 'P0',
    subsystem: 'Assembly & Solder QC',
    name: 'Controlled Assembly (No Suspect Solder Paste)',
    procedure:
      'Assemble fresh Smart Switch PCB using verified solder wire/fresh paste, clean thoroughly with IPA, inspect QFN pins & IPEX 1 connector under microscope.',
    passCriteria: 'Zero solder bridges, zero flux contamination, clean continuity on all traces.',
    tools: 'Microscope, IPA, Fresh Solder',
    defaultOwner: 'Kareem Sawyy',
    notesHint: 'Rules out Dec 16 paste/contamination',
  },
  {
    id: 'SW-HW-03',
    suite: 'switch_hw',
    priority: 'P0',
    subsystem: 'Power Rail (5V / 3.3V)',
    name: 'Oscilloscope Power-On Transient & Spike Test',
    procedure:
      'Probe 5V and 3.3V rails with oscilloscope (single-shot trigger at >5.2V / <3.0V) across 10 power-on cycles.',
    passCriteria: '5V rail stays 4.8V–5.2V (zero spikes > 5.3V); 3.3V rail stays 3.2V–3.4V with clean ramp.',
    tools: 'Oscilloscope (10x Probe)',
    defaultOwner: 'Kareem Sawyy',
    notesHint: 'Critical: checks >5V spike burning TS04',
  },
  {
    id: 'SW-HW-04',
    suite: 'switch_hw',
    priority: 'P0',
    subsystem: 'Power Rail + Relay Load',
    name: 'Relay Switching Inductive Spike & Dip Test',
    procedure:
      'Connect real AC lighting load (LED/inductive) to all gangs. Toggle relays 50 times rapidly while capturing 5V & 3.3V rails on scope.',
    passCriteria: 'Zero >5.3V overshoot on 5V rail; zero <2.9V brownout dip on 3.3V rail; zero ESP32 resets.',
    tools: 'Oscilloscope, AC Load',
    defaultOwner: 'Kareem Sawyy',
    notesHint: 'Checks relay coil/AC kickback into rail',
  },
  {
    id: 'SW-HW-05',
    suite: 'switch_hw',
    priority: 'P0',
    subsystem: 'ESP32 Stability',
    name: 'Capture esp_reset_reason() on UART',
    procedure:
      'Connect UART logger during boot and continuous operation; log exact reset reason if any reset occurs.',
    passCriteria: 'Zero unexpected resets (no ESP_RST_BROWNOUT, no ESP_RST_WDT, no ESP_RST_PANIC).',
    tools: 'USB-UART Adapter, PC',
    defaultOwner: 'Kareem / Amr',
    notesHint: 'Proves if Dec 17-20 reset is BOD or SW',
  },
  {
    id: 'SW-HW-06',
    suite: 'switch_hw',
    priority: 'P0',
    subsystem: 'Touch IC (TS04)',
    name: 'TS04 VCC Stability & Multi-Channel Stress Test',
    procedure:
      'Measure TS04 VCC pin directly during boot & relay switching; perform 200 touch presses across all 2/3 channels with glass mounted.',
    passCriteria: '0 burned TS04 ICs, stable VCC ≤ 5.2V, 100% accurate touch detection with zero false triggers.',
    tools: 'Multimeter, Scope, Glass Panel',
    defaultOwner: 'Kareem Sawyy',
    notesHint: 'Closes Dec 17 TS04 burnout blocker',
  },
  {
    id: 'SW-HW-07',
    suite: 'switch_hw',
    priority: 'P0',
    subsystem: 'Thermal Safety',
    name: 'Thermal Camera Load Inspection',
    procedure:
      'Run Smart Switch with Wi-Fi active and all relays ON under rated AC load for 30 minutes; inspect with thermal camera.',
    passCriteria: 'ESP32, LDO/Buck, 100nF caps, and relays stay < 65°C with no localized hotspot.',
    tools: 'Thermal Camera',
    defaultOwner: 'Kareem Sawyy',
    notesHint: 'Re-verifies Dec 16 ESP32 heating fix',
  },
  {
    id: 'SW-HW-08',
    suite: 'switch_hw',
    priority: 'P1',
    subsystem: 'Touch Calibration',
    name: 'Tempered Glass Thickness & Match-Your-Space Finish Test',
    procedure:
      'Test touch sensitivity through standard & printed Match Your Space tempered glass panels.',
    passCriteria: 'Consistent touch response on all 2/3 gangs without double-triggering or dead zones.',
    tools: 'Printed Glass Samples',
    defaultOwner: 'Kareem Sawyy',
    notesHint: 'Required for Demo Kit 4-room finishes',
  },
  {
    id: 'SW-HW-09',
    suite: 'switch_hw',
    priority: 'P1',
    subsystem: 'Electrical Safety',
    name: 'AC Isolation & Rated Current Endurance',
    procedure:
      'Run rated lighting load on all channels continuously for 2 hours; verify terminal temperature & creepage/clearance.',
    passCriteria: 'No overheating terminals, no arcing, clean relay release.',
    tools: 'AC Load Bank, Clamp Meter',
    defaultOwner: 'Kareem Sawyy',
  },
  {
    id: 'SW-HW-10',
    suite: 'switch_hw',
    priority: 'P0',
    subsystem: 'Release Gate',
    name: '24-Hour Continuous Hardware Burn-In',
    procedure:
      'Power unit continuously for 24 hours on AC mains with Wi-Fi connected and automated relay toggling every 5 minutes.',
    passCriteria: '24/24 hours uptime, 0 resets, 0 TS04 failures, 0 relay lockups.',
    tools: 'AC Mains, Serial Logger',
    defaultOwner: 'Kareem Sawyy',
    notesHint: 'MANDATORY GATE before 20-unit order',
  },

  // Smart Switch - Firmware & OTA (9 tests)
  {
    id: 'SW-FW-01',
    suite: 'switch_fw',
    priority: 'P0',
    subsystem: 'Provisioning',
    name: '60-Second AP Pairing Timer & Reset Button',
    procedure:
      'Hold pairing button to open SoftAP; verify AP closes automatically at 60s if idle, and stays open when mobile app calls /api/status.',
    passCriteria: 'AP timer expires at 60s ±2s; cancel-on-request and second-hold close work reliably (ba4f1d1).',
    tools: 'Android Phone, UART',
    defaultOwner: 'Amr Ahmed',
  },
  {
    id: 'SW-FW-02',
    suite: 'switch_fw',
    priority: 'P0',
    subsystem: 'Provisioning & mDNS',
    name: 'Mobile App 90s mDNS Handoff Test',
    procedure:
      'Provision fresh Smart Switch via Flutter app (v1.0.10 b14, b200e1e) on 2 different routers.',
    passCriteria: 'App discovers switch on home Wi-Fi within 90s, completes claim PUBACK, and erases claim token.',
    tools: 'Android Phone, 2 Routers',
    defaultOwner: 'Ashraf / Amr',
  },
  {
    id: 'SW-FW-03',
    suite: 'switch_fw',
    priority: 'P0',
    subsystem: 'Cloud / TLS',
    name: '20-Boot Wi-Fi + mTLS + MQTT Stability Test',
    procedure:
      'Power-cycle provisioned switch 20 times on main router & secondary AP; log TCP, TLS, MQTT connect times and EMQX broker logs.',
    passCriteria: '≥ 95% first-attempt connect < 10s; zero unexplained MBEDTLS_ERR_SSL_CONN_EOF (-0x7280) stalls.',
    tools: 'Router, EMQX Logs, UART',
    defaultOwner: 'Amr / Marwan',
    notesHint: 'Isolates Dec 16 -0x7280 TLS drop',
  },
  {
    id: 'SW-FW-04',
    suite: 'switch_fw',
    priority: 'P0',
    subsystem: 'Local-First Control',
    name: 'Offline LAN HTTPS Control (Internet-Disconnect Test)',
    procedure:
      'Disconnect router WAN (internet off); control all 2/3 switch relays from Flutter app over local LAN.',
    passCriteria: 'All commands succeed < 300ms with internet disconnected; physical touch updates app state.',
    tools: 'Router (WAN unplugged)',
    defaultOwner: 'Amr / Marwan',
    notesHint: 'Core Demo Kit selling point',
  },
  {
    id: 'SW-FW-05',
    suite: 'switch_fw',
    priority: 'P0',
    subsystem: 'Touch Firmware',
    name: 'Interrupt-Driven TS04 Input & Anti-Noise Check',
    procedure:
      'Leave switch idle near AC noise/fluorescent loads for 4 hours; verify GPIO39/34/35 interrupt debounce (no polling).',
    passCriteria: 'Zero random/ghost switching events; instant physical touch response < 100ms.',
    tools: 'AC Noise Load, UART',
    defaultOwner: 'Amr Ahmed',
    notesHint: 'Verifies Oct 12 GPIO39 noise fix',
  },
  {
    id: 'SW-FW-06',
    suite: 'switch_fw',
    priority: 'P0',
    subsystem: 'OTA Update',
    name: 'OTA Download & Healthy-Image Confirmation',
    procedure:
      'Trigger OTA update to new version on rollback-enabled bootloader; observe ota_0 → ota_1 boot & confirmation.',
    passCriteria: 'Downloads cleanly, boots new slot, connects MQTT, confirms healthy image < 15s (d57a8da).',
    tools: 'Engineer App, AWS S3',
    defaultOwner: 'Amr Ahmed',
  },
  {
    id: 'SW-FW-07',
    suite: 'switch_fw',
    priority: 'P0',
    subsystem: 'OTA Safety',
    name: 'Intentional Unhealthy Image OTA Rollback Test',
    procedure:
      'Push an intentionally failing test image (crashes before health confirm) via OTA.',
    passCriteria: 'Bootloader automatically rolls back to previous healthy slot and reconnects without bricking.',
    tools: 'Test Bad Firmware, UART',
    defaultOwner: 'Amr Ahmed',
    notesHint: 'Untested as of Dec 15 — MUST PASS',
  },
  {
    id: 'SW-FW-08',
    suite: 'switch_fw',
    priority: 'P1',
    subsystem: 'Security Hygiene',
    name: 'Verify Signed OTA URL Removed from Logs',
    procedure: 'Capture full UART serial output during an OTA download.',
    passCriteria: 'Temporary pre-signed S3 download URL is NOT printed in serial logs.',
    tools: 'UART Logger',
    defaultOwner: 'Amr Ahmed',
    notesHint: 'Flagged in Dec 15 report',
  },
  {
    id: 'SW-FW-09',
    suite: 'switch_fw',
    priority: 'P1',
    subsystem: 'Power Recovery',
    name: 'Rapid Power-Cycle & Relay State Recovery',
    procedure:
      'Perform 20 rapid power-cycles (3s ON / 2s OFF); verify NVS credentials, Wi-Fi reconnect, and relay default state.',
    passCriteria: 'Zero NVS corruption; switch reconnects automatically and preserves configured power-on state.',
    tools: 'AC Switch, UART',
    defaultOwner: 'Amr Ahmed',
  },

  // SPX Home & Core - DVT (16 tests)
  {
    id: 'HC-RTC-01',
    suite: 'home_core',
    priority: 'P0',
    subsystem: 'SPX Home Only — RTC (DS1307)',
    name: 'R1 — VBAT Backfeed / Charging-Circuit Check',
    procedure:
      '1) Remove CR2032 battery.\n2) Power Gateway with 12V and measure empty battery holder voltage.\n3) Re-insert fresh 3.0V CR2032 on 12V and measure VBAT & reverse current.',
    passCriteria:
      'Empty holder < 0.1V; with CR2032 installed on 12V: 2.8V ≤ VBAT ≤ 3.3V (strictly ≤ 3.5V) & 0 µA charging current.',
    tools: 'Multimeter (DMM)',
    defaultOwner: 'Kareem / Amr',
    notesHint: 'CRITICAL: Dec 24 measured 4.1V (>3.5V max)',
  },
  {
    id: 'HC-RTC-02',
    suite: 'home_core',
    priority: 'P0',
    subsystem: 'SPX Home Only — RTC (DS1307)',
    name: 'R2 — 24-Hour Power-Off Retention & Drift Test',
    procedure:
      '1) Sync UTC via NTP & confirm DS1307 readback.\n2) Disconnect ALL power (12V + USB) for 24h (min 12h).\n3) Boot offline and compare RTC vs wall clock & measure VBAT drop.',
    passCriteria: 'CH = 0, time drift ≤ ±5 sec / 24h, battery voltage drop < 0.02V.',
    tools: 'Multimeter, Reference Clock',
    defaultOwner: 'Amr Ahmed',
    notesHint: 'Verifies crystal accuracy & backup drain',
  },
  {
    id: 'HC-RTC-03',
    suite: 'home_core',
    priority: 'P1',
    subsystem: 'SPX Home Only — RTC (DS1307)',
    name: 'R3 — 20× Rapid Power-Cycle Corruption Test',
    procedure: 'Run 20 consecutive power-cycles (3s ON / 2s OFF) on 12V while offline.',
    passCriteria: 'RTC never resets to 2000-01-01; CH = 0; Africa/Cairo NVS timezone & schedule table intact.',
    tools: '12V Supply, UART',
    defaultOwner: 'Amr Ahmed',
  },
  {
    id: 'HC-RTC-04',
    suite: 'home_core',
    priority: 'P1',
    subsystem: 'SPX Home Only — RTC & Schedules',
    name: 'R4 — Offline Schedule Execution & Cairo DST Check',
    procedure:
      'Boot offline with saved Africa/Cairo DST policy (a03a3dc) and trigger local + child schedules via PC Editor.',
    passCriteria: 'Schedules execute at exact HH:MM:SS on local & child relays per offline RTC trust policy.',
    tools: 'PC Config Editor, UART',
    defaultOwner: 'Amr Ahmed',
    notesHint: 'Verify against a03a3dc / 9bd912d',
  },
  {
    id: 'HC-ETH-01',
    suite: 'home_core',
    priority: 'P0',
    subsystem: 'SPX Home Only — Ethernet (LAN8720AI)',
    name: 'E1 — 30-Boot Cold PHY OUI Reliability Test',
    procedure:
      'Power strictly from 12V (not USB). Run 20 cold boots with Ethernet cable plugged + 10 cold boots with cable unplugged.',
    passCriteria: "30/30 boots initialize LAN8720AI cleanly with ZERO 'wrong chip OUI' errors.",
    tools: '12V Supply, Switch, UART',
    defaultOwner: 'Amr / Kareem',
    notesHint: 'If fail: scope 3.3V, nRST & 50MHz RMII',
  },
  {
    id: 'HC-ETH-02',
    suite: 'home_core',
    priority: 'P0',
    subsystem: 'SPX Home Only — Ethernet (LAN8720AI)',
    name: 'E2 — Link-Up Latency Isolation (2 Switches)',
    procedure:
      'Run 10 boots on Router A + 10 boots on Switch B with known-good Cat5e/6 cable; log PHY init, Link Up, DHCP IP, MQTT timestamps.',
    passCriteria: 'Link Up ≤ 5s (95% of boots) and DHCP IP ≤ 10s on both switches (no 56s stalls).',
    tools: '2 Switches, Cat6, UART',
    defaultOwner: 'Amr Ahmed',
    notesHint: 'Fixes Dec 10 2.1s–56.6s variance',
  },
  {
    id: 'HC-ETH-03',
    suite: 'home_core',
    priority: 'P0',
    subsystem: 'SPX Home Only — Ethernet (LAN8720AI)',
    name: 'E3 — 60s Cable Unplug / Replug Recovery',
    procedure:
      'Unplug Ethernet cable for 60s while online; verify local inputs/relays/interlocks work; replug cable. Repeat 5 times.',
    passCriteria: 'Zero local control stalls or resets while unplugged; IP + MQTT recover ≤ 15s in 5/5 runs.',
    tools: 'Ethernet Switch, UART',
    defaultOwner: 'Amr Ahmed',
  },
  {
    id: 'HC-ETH-04',
    suite: 'home_core',
    priority: 'P0',
    subsystem: 'SPX Home Only — Ethernet + Modbus',
    name: 'E4 — 12-Hour Stability & Heap Soak Test',
    procedure:
      'Run Gateway on Ethernet + 2× relay_board_8 slaves for 12h with periodic LAN HTTPS reads & MQTT relay commands every 5 min.',
    passCriteria: '0 unexpected reboots, free heap stable (≥ 65 KB, no -0x7F00 SSL error), < 1% Modbus retries.',
    tools: '2× Relay8, PC Script, UART',
    defaultOwner: 'Amr Ahmed',
  },
  {
    id: 'HC-MOD-01',
    suite: 'home_core',
    priority: 'P0',
    subsystem: 'Core & Home — Relay Board 8 (HW)',
    name: 'Incoming PCB Continuity QC (All 8 Channels)',
    procedure:
      'Run avometer continuity test across all 8 input terminals → ULN → ESP32 GPIOs (4,16,17,21,22,26,27,14) and relay outputs.',
    passCriteria: '100% trace continuity on all 8 inputs & 8 outputs (no broken GPIO4→ULN1 or ch8→ULN8 tracks).',
    tools: 'Multimeter / QC Jig',
    defaultOwner: 'Kareem Sawyy',
    notesHint: 'Catches Dec 17 broken-track defect',
  },
  {
    id: 'HC-MOD-02',
    suite: 'home_core',
    priority: 'P0',
    subsystem: 'Core & Home — Modbus Identity',
    name: 'Slave Power-Cycle Address Persistence & Recovery',
    procedure:
      'Commission 2× relay_board_8 (Factory IDs in 0x1A000). Power-cycle slaves individually, then reboot Gateway.',
    passCriteria: 'Slaves restore saved Modbus addresses automatically without button hold; Gateway maps exact Factory IDs.',
    tools: 'Gateway + 2× Relay8',
    defaultOwner: 'Amr Ahmed',
  },
  {
    id: 'HC-MOD-03',
    suite: 'home_core',
    priority: 'P0',
    subsystem: 'Core & Home — Modbus Safety',
    name: 'Offline Slave Address Reservation (NVS)',
    procedure: 'Power OFF Slave #1, reboot Gateway, then commission a new Slave #3.',
    passCriteria: "Gateway preserves Slave #1's address in NVS and assigns Slave #3 a free address (zero collision).",
    tools: 'Gateway + 3× Relay8',
    defaultOwner: 'Amr Ahmed',
    notesHint: 'Currently RAM-only — fix before Pilot',
  },
  {
    id: 'HC-MOD-04',
    suite: 'home_core',
    priority: 'P0',
    subsystem: 'Core & Home — Performance',
    name: 'Input-to-Output End-to-End Latency Check',
    procedure:
      'Trigger physical input on relay_board_8 controlling a Gateway or Slave relay; measure physical delay (10 trials).',
    passCriteria: 'Consistent end-to-end latency ≤ 150ms (100ms FC02 poll + 10ms debounce, cf11a69/13e7f87).',
    tools: 'Stopwatch / Scope',
    defaultOwner: 'Amr Ahmed',
  },
  {
    id: 'HC-RUL-01',
    suite: 'home_core',
    priority: 'P0',
    subsystem: 'Core & Home — Interlock Safety',
    name: 'Curtain/Motor Interlock & 50ms Break-Before-Make',
    procedure:
      'Configure interlock pair via PC Editor; command opposite relay ON via MQTT, LAN HTTPS, and physical input rule.',
    passCriteria: 'Peer relay ALWAYS turns OFF before target turns ON with ≥ 50ms break interval; never both ON simultaneously.',
    tools: 'PC Editor, Scope / LEDs',
    defaultOwner: 'Amr Ahmed',
    notesHint: 'Critical for curtain motors (d2b4e1c)',
  },
  {
    id: 'HC-RUL-02',
    suite: 'home_core',
    priority: 'P0',
    subsystem: 'Core & Home — Ordered Rules',
    name: 'Multi-Action Ordered Input Rules (9bd912d) Validation',
    procedure:
      'Configure 3–8 ordered actions on local & child relays via PC Editor; verify execution order, HTTPS readback, and reboot persistence.',
    passCriteria: 'Exact execution order verified on hardware; zero SSL -0x7F00 heap errors; survives reboot (or freeze a03a3dc).',
    tools: 'PC Editor, Gateway, Relay8',
    defaultOwner: 'Amr Ahmed',
    notesHint: '48h decision gate: 9bd912d vs a03a3dc',
  },
  {
    id: 'HC-APP-01',
    suite: 'home_core',
    priority: 'P0',
    subsystem: 'App & Cloud (V1)',
    name: 'Home Ethernet & Core Wi-Fi Provisioning + MQTT ACL Revocation',
    procedure:
      '1) Provision SPX Home via Ethernet (_spx-setup._tcp.local) and SPX Core via Wi-Fi SoftAP.\n2) Share Home to User B, then revoke User B access.',
    passCriteria: 'Provisioning succeeds cleanly; User B immediately loses MQTT & LAN control upon revocation.',
    tools: '2 Android Phones, EMQX',
    defaultOwner: 'Marwan / Khedrawy',
    notesHint: 'Closes V1 security gate',
  },
  {
    id: 'HC-SKU-01',
    suite: 'home_core',
    priority: 'P1',
    subsystem: 'Manufacturing SKU',
    name: 'Model & Uplink Build Verification (Home H16/H32 vs Core C16/C32)',
    procedure:
      'Verify flashed binary & hardware match unit SKU label (Home H16 [8R/8DI] & H32 [16R/16DI] with Ethernet+RTC vs Core C16 [8R/8DI] & C32 [16R/16DI] with Wi-Fi+RS485 only) and Factory ID is logged in Odoo/Sheet.',
    passCriteria: '100% match between hardware enclosure/SKU (SPX-HM-H16-EW / SPX-HM-H32-EWA / SPX-CR-C16-W / SPX-CR-C32-W), I/O count (8R/8DI vs 16R/16DI), flashed image, Factory ID, and QC log.',
    tools: 'PC Flasher, Label Printer',
    defaultOwner: 'Operations / Amr',
    notesHint: 'Core C16/C32 = Wi-Fi+RS485 (No Eth/RTC); Home H16/H32 = Eth+Wi-Fi+RS485+RTC',
  },
];

export const PILOT_BATCH_60_UNITS: PilotUnitDef[] = [
  ...Array.from({ length: 20 }, (_, i) => ({
    unitCode: `SW-${String(i + 1).padStart(2, '0')}`,
    sku: 'SPX Smart Switch' as const,
    variant: i < 10 ? '2-Gang' : '3-Gang',
    defaultUplink: 'Wi-Fi' as const,
  })),
  ...Array.from({ length: 20 }, (_, i) => ({
    unitCode: `HM-${String(i + 1).padStart(2, '0')}`,
    sku: 'SPX Home' as const,
    variant: i < 10 ? 'H16 (8R/8DI)' : 'H32 (16R/16DI)',
    defaultUplink: 'Ethernet' as const,
  })),
  ...Array.from({ length: 20 }, (_, i) => ({
    unitCode: `CR-${String(i + 1).padStart(2, '0')}`,
    sku: 'SPX Core' as const,
    variant: i < 10 ? 'C16 (8R/8DI)' : 'C32 (16R/16DI)',
    defaultUplink: 'Wi-Fi' as const,
  })),
];

export interface SuiteSummary {
  total: number;
  passed: number;
  failed: number;
  blocked: number;
  pending: number;
  p0Total: number;
  p0Passed: number;
  p0Open: number;
}

export interface DvtOverallSummary extends SuiteSummary {
  passRate: number;
  verdict: 'PILOT GO' | 'HOLD — P0 OPEN';
  bySuite: Record<QcSuiteId, SuiteSummary>;
}

const emptySuite = (): SuiteSummary => ({
  total: 0,
  passed: 0,
  failed: 0,
  blocked: 0,
  pending: 0,
  p0Total: 0,
  p0Passed: 0,
  p0Open: 0,
});

export function computeDvtSummary(
  resultsMap: Record<string, { status?: QcStatus } | undefined> = {}
): DvtOverallSummary {
  const bySuite: Record<QcSuiteId, SuiteSummary> = {
    switch_hw: emptySuite(),
    switch_fw: emptySuite(),
    home_core: emptySuite(),
  };

  let total = 0;
  let passed = 0;
  let failed = 0;
  let blocked = 0;
  let pending = 0;
  let p0Total = 0;
  let p0Passed = 0;

  for (const item of DVT_TEST_CATALOG) {
    const status: QcStatus = resultsMap?.[item.id]?.status || 'Pending';
    const suite = bySuite[item.suite];
    total += 1;
    suite.total += 1;

    if (status === 'PASS') {
      passed += 1;
      suite.passed += 1;
    } else if (status === 'FAIL') {
      failed += 1;
      suite.failed += 1;
    } else if (status === 'BLOCKED') {
      blocked += 1;
      suite.blocked += 1;
    } else {
      pending += 1;
      suite.pending += 1;
    }

    if (item.priority === 'P0') {
      p0Total += 1;
      suite.p0Total += 1;
      if (status === 'PASS') {
        p0Passed += 1;
        suite.p0Passed += 1;
      } else {
        suite.p0Open += 1;
      }
    }
  }

  const p0Open = p0Total - p0Passed;
  const passRate = total > 0 ? Math.round((passed / total) * 100) : 0;

  return {
    total,
    passed,
    failed,
    blocked,
    pending,
    p0Total,
    p0Passed,
    p0Open,
    passRate,
    verdict: p0Open === 0 ? 'PILOT GO' : 'HOLD — P0 OPEN',
    bySuite,
  };
}

export function computePilotUnitVerdict(
  record?: PilotUnitRecord,
  sku?: PilotUnitDef['sku']
): QcUnitGateStatus {
  const gates: QcUnitGateStatus[] =
    sku === 'SPX Core'
      ? [
          record?.pcbPower || 'Pending',
          record?.relaysInputs || 'Pending',
          record?.networkClaim || 'Pending',
          record?.burnIn || 'Pending',
        ]
      : [
          record?.pcbPower || 'Pending',
          record?.rtcTouch || 'Pending',
          record?.relaysInputs || 'Pending',
          record?.networkClaim || 'Pending',
          record?.burnIn || 'Pending',
        ];
  if (gates.some((g) => g === 'FAIL')) return 'FAIL';
  if (gates.every((g) => g === 'PASS')) return 'PASS';
  return 'Pending';
}
