import { collection, doc, writeBatch, getDocs, getDoc, setDoc, query, limit } from 'firebase/firestore';
import { db } from '../firebase';
import toast from 'react-hot-toast';

export interface DatabaseStats {
  productsCount: number;
  phasesCount: number;
  tasksCount: number;
  usersCount: number;
  inventoryCount: number;
  bomsCount: number;
  gtmCount: number;
  reportsCount: number;
  pricingCount: number;
  knowledgeCount: number;
  totalRecords: number;
  isEmpty: boolean;
}

export const MASTER_PRODUCTS = [
  {
    id: 'prod-spx-4ch',
    name: 'SPX Smart Touch Switch 4CH',
    description: '4-Channel Smart Touch Switch using ESP32-WROOM-32D, CAP1188 capacitive touch, HLK-5M05 isolated AC-DC supply, 4x 10A Relays, and Edge-AI 100% Offline Logic for smart homes & hotels.',
    status: 'Active',
    imageUrl: 'https://images.unsplash.com/photo-1558002038-1055907df827?w=600&auto=format&fit=crop&q=60',
    ownerId: 'wrenad24@gmail.com',
    phases: [
      {
        id: 'phase-spx-hw',
        name: 'Hardware & PCB Design',
        order: 1,
        status: 'Completed',
        tasks: [
          {
            title: 'Schematic Design & Power Management',
            expectedOutput: 'Complete Altium schematic with HLK-5M05 step-down AC-DC, 3.3V AMS1117 LDO, ESP32-WROOM-32D pin mapping, and CAP1188 I2C touch routing.',
            status: 'Completed',
            estimatedEffort: 16,
            dueDate: '2026-09-10'
          },
          {
            title: '220V/5V Galvanic Isolation & Creepage Rules',
            expectedOutput: 'PCB layout enforcing strict >3.5mm creepage/clearance between high-voltage 220V AC relay traces and low-voltage MCU digital signals.',
            status: 'Completed',
            estimatedEffort: 20,
            dueDate: '2026-09-15'
          },
          {
            title: 'Touch Panel Noise Immunity & 3mm Glass Calibration',
            expectedOutput: 'Capacitive touch electrode sizing and RC low-pass filter design tuned for 3mm tempered glass overlay with zero ghost touches.',
            status: 'Completed',
            estimatedEffort: 12,
            dueDate: '2026-09-20'
          },
          {
            title: 'BOM Optimization & Gerber Release',
            expectedOutput: 'Full Bill of Materials with verified JLCPCB / LCSC part numbers, Pick & Place centroid files, and drill charts released for fab.',
            status: 'Completed',
            estimatedEffort: 8,
            dueDate: '2026-09-22'
          }
        ]
      },
      {
        id: 'phase-spx-fw',
        name: 'Embedded Firmware & Edge Logic',
        order: 2,
        status: 'In Progress',
        tasks: [
          {
            title: 'FreeRTOS Architecture & Task Isolation',
            expectedOutput: 'Modular FreeRTOS firmware separating capacitive touch polling (Core 0, Priority 5), MQTT networking (Core 0, Priority 3), and relay debounce (Core 1).',
            status: 'Completed',
            estimatedEffort: 24,
            dueDate: '2026-09-28'
          },
          {
            title: '100% Offline Edge Rules Engine',
            expectedOutput: 'NVS-backed logic execution enabling direct wall-switch toggle and inter-channel mutual exclusion (interlock for shutters) with <20ms latency without Wi-Fi.',
            status: 'In Progress',
            estimatedEffort: 30,
            dueDate: '2026-10-05'
          },
          {
            title: 'mDNS & Local HTTP REST API',
            expectedOutput: 'Local REST server on port 80 with secure token auth allowing local home automation hubs (Home Assistant / SPX Hub) direct zero-cloud control.',
            status: 'In Progress',
            estimatedEffort: 18,
            dueDate: '2026-10-10'
          },
          {
            title: 'Dual-Partition OTA Firmware Updates',
            expectedOutput: 'Fail-safe ESP32 OTA flashing using two OTA partitions with automated rollback on bootloop or checksum mismatch.',
            status: 'Pending',
            estimatedEffort: 15,
            dueDate: '2026-10-18'
          }
        ]
      },
      {
        id: 'phase-spx-cloud',
        name: 'Cloud & IoT Infrastructure',
        order: 3,
        status: 'Pending',
        tasks: [
          {
            title: 'AWS IoT Core Device Provisioning & X.509 Certs',
            expectedOutput: 'Automated fleet provisioning script generating unique device certificates, private keys, and restricted IAM policies per MAC address.',
            status: 'Pending',
            estimatedEffort: 20,
            dueDate: '2026-10-25'
          },
          {
            title: 'Device Shadow State Synchronization',
            expectedOutput: 'Bi-directional state sync utilizing AWS IoT Device Shadows (desired vs reported states) with delta notifications.',
            status: 'Pending',
            estimatedEffort: 16,
            dueDate: '2026-11-02'
          }
        ]
      },
      {
        id: 'phase-spx-qa',
        name: 'QA & Environmental Testing',
        order: 4,
        status: 'Pending',
        tasks: [
          {
            title: 'Continuous 10A Electrical Load Stress Test',
            expectedOutput: '48-hour continuous cycle switching 4x 10A inductive motor and LED driver loads measuring relay contact resistance and temperature rise.',
            status: 'Pending',
            estimatedEffort: 25,
            dueDate: '2026-11-10'
          },
          {
            title: 'Thermal Chamber Testing in Sealed Wall Box',
            expectedOutput: 'Thermal camera mapping inside standard Egyptian wall conduit at 50°C ambient, ensuring HLK-5M05 remains under 65°C.',
            status: 'Pending',
            estimatedEffort: 18,
            dueDate: '2026-11-15'
          }
        ]
      },
      {
        id: 'phase-spx-prod',
        name: 'Pilot Production (100 Units)',
        order: 5,
        status: 'Pending',
        tasks: [
          {
            title: 'Pogo-Pin Automated Flashing & Test Jig',
            expectedOutput: 'Custom bed-of-nails test jig that flashes bootloader, tests 4 touch channels, fires 4 relays, measures Wi-Fi RSSI, and prints QR serial in 15 seconds.',
            status: 'Pending',
            estimatedEffort: 30,
            dueDate: '2026-11-25'
          },
          {
            title: 'Final Assembly & Packaging QC',
            expectedOutput: 'Assembly of 100 units into V0 fire-retardant PC enclosure, glass bonding, screw terminal torque check, and barcoding.',
            status: 'Pending',
            estimatedEffort: 40,
            dueDate: '2026-12-05'
          }
        ]
      }
    ]
  },
  {
    id: 'prod-spx-central',
    name: 'SPX Centralized Automation Board',
    description: 'Commercial DIN-Rail centralized smart distribution board. 12x 16A Relays, 12x Opto-isolated Digital Inputs, Ethernet LAN8720, RS485 Modbus, DS3231 RTC, Hardware Watchdog, and ESP32-S3 for Hotels, Villas & High-End Projects.',
    status: 'Active',
    imageUrl: 'https://images.unsplash.com/photo-1581092160607-ee22621dd758?w=600&auto=format&fit=crop&q=60',
    ownerId: 'wrenad24@gmail.com',
    phases: [
      {
        id: 'phase-central-hw',
        name: 'Hardware & DIN Architecture',
        order: 1,
        status: 'In Progress',
        tasks: [
          {
            title: 'ESP32-S3 Module & Memory Layout',
            expectedOutput: 'Schematic integrating ESP32-S3-WROOM-1 with 8MB PSRAM and 16MB Flash, routing high-speed USB-JTAG and Ethernet lines.',
            status: 'Completed',
            estimatedEffort: 20,
            dueDate: '2026-09-18'
          },
          {
            title: 'Power & Protection Circuitry (24V/12V DC Input)',
            expectedOutput: 'Wide-input Buck converter (9-36V to 5V 3A), reverse polarity protection diode, TVS diodes, and PTC auto-reset fuses.',
            status: 'In Progress',
            estimatedEffort: 16,
            dueDate: '2026-10-02'
          },
          {
            title: 'Ethernet PHY (LAN8720) & Isolated RS485',
            expectedOutput: 'RMII routing for LAN8720 Ethernet with 50MHz clock filtering and isolated MAX13487 RS485 transceiver with auto-direction.',
            status: 'In Progress',
            estimatedEffort: 22,
            dueDate: '2026-10-08'
          },
          {
            title: '12x 16A Relay Bank with Creepage Slots',
            expectedOutput: 'High-current copper pours (2oz copper) with physical air gap isolation slots under relay contacts supporting 16A continuous per channel.',
            status: 'Pending',
            estimatedEffort: 24,
            dueDate: '2026-10-15'
          }
        ]
      },
      {
        id: 'phase-central-fw',
        name: 'Firmware & Industrial Protocols',
        order: 2,
        status: 'Pending',
        tasks: [
          {
            title: 'Modbus RTU / RS485 Server Engine',
            expectedOutput: 'Firmware supporting standard Modbus RTU holding registers for relay state control and coil status reading by external BMS/PLCs.',
            status: 'Pending',
            estimatedEffort: 28,
            dueDate: '2026-10-28'
          },
          {
            title: 'External DS3231 RTC & Hardware Watchdog',
            expectedOutput: 'Accurate offline real-time clock synchronization and external hardware watchdog timer heartbeat pulsing with auto-recovery.',
            status: 'Pending',
            estimatedEffort: 16,
            dueDate: '2026-11-05'
          }
        ]
      }
    ]
  },
  {
    id: 'prod-air-quality',
    name: 'Smart Environmental Air Quality Station',
    description: 'Indoor air monitoring station measuring CO2 (Sensirion SCD40), PM2.5/PM10 (PMS5003), TVOC Index (SGP40), Temperature & Humidity (SHT40) with 1.54-inch E-Ink display.',
    status: 'Active',
    imageUrl: 'https://images.unsplash.com/photo-1527689368864-3a821dbccc34?w=600&auto=format&fit=crop&q=60',
    ownerId: 'wrenad24@gmail.com',
    phases: [
      {
        id: 'phase-air-sensors',
        name: 'Sensor Calibration & Enclosure Flow',
        order: 1,
        status: 'In Progress',
        tasks: [
          {
            title: 'SCD40 Photoacoustic NDIR CO2 Calibration',
            expectedOutput: 'I2C driver implementing Sensirion ASC (Automatic Self-Calibration) with forced baseline recalibration routines in firmware.',
            status: 'In Progress',
            estimatedEffort: 18,
            dueDate: '2026-10-04'
          },
          {
            title: '3D Enclosure Passive Airflow Channeling',
            expectedOutput: 'CFD thermal and airflow simulation of 3D printable desktop enclosure preventing MCU heat dissipation from skewing temperature sensor readings.',
            status: 'Pending',
            estimatedEffort: 14,
            dueDate: '2026-10-12'
          }
        ]
      }
    ]
  },
  {
    id: 'prod-radar-node',
    name: 'Human Presence & Illuminance Radar Sensor',
    description: '24GHz mmWave radar (HLK-LD2410C) micro-motion presence detector with BH1750 ambient light lux sensing, Bluetooth BLE mesh & ESP32-C3.',
    status: 'Active',
    imageUrl: 'https://images.unsplash.com/photo-1518770660439-4636190af475?w=600&auto=format&fit=crop&q=60',
    ownerId: 'wrenad24@gmail.com',
    phases: [
      {
        id: 'phase-radar-tuning',
        name: 'Radar Tuning & False-Trigger Elimination',
        order: 1,
        status: 'In Progress',
        tasks: [
          {
            title: 'Distance Gate & Energy Threshold Profiling',
            expectedOutput: 'Multi-gate energy threshold calibration algorithms to eliminate false triggers from ceiling fans and curtains while detecting breath micro-motion.',
            status: 'In Progress',
            estimatedEffort: 22,
            dueDate: '2026-10-08'
          }
        ]
      }
    ]
  }
];

export const MASTER_USERS = [
  {
    uid: 'wrenad-admin-id',
    name: 'Renad (Admin)',
    email: 'wrenad24@gmail.com',
    role: 'admin'
  },
  {
    uid: 'user-hardware-lead',
    name: 'Eng. Ahmed Mansour (Hardware Specialist)',
    email: 'hardware@smartpyramids.com',
    role: 'hardware'
  },
  {
    uid: 'user-firmware-lead',
    name: 'Eng. Omar Tarek (Firmware Engineer)',
    email: 'firmware@smartpyramids.com',
    role: 'firmware'
  },
  {
    uid: 'user-cloud-lead',
    name: 'Eng. Youssef Nabil (Cloud & IoT Architect)',
    email: 'cloud@smartpyramids.com',
    role: 'cloud'
  }
];

export const MASTER_INVENTORY = [
  {
    id: 'inv-esp32-wroom',
    name: 'ESP32-WROOM-32D (16MB)',
    category: 'Microcontrollers',
    quantity: 450,
    unitCost: 2.85,
    minThreshold: 100,
    location: 'Bin A-04',
    supplier: 'Espressif / Mouser',
    notes: 'Primary MCU for SPX Smart Switch 4CH'
  },
  {
    id: 'inv-esp32-s3',
    name: 'ESP32-S3-WROOM-1-N16R8 (16MB Flash, 8MB PSRAM)',
    category: 'Microcontrollers',
    quantity: 180,
    unitCost: 4.10,
    minThreshold: 50,
    location: 'Bin A-05',
    supplier: 'Espressif / LCSC',
    notes: 'MCU for Centralized Board & Edge-AI Hub'
  },
  {
    id: 'inv-cap1188',
    name: 'CAP1188-1-CP-TR (8-Ch Capacitive Touch QFN-24)',
    category: 'Sensors / ICs',
    quantity: 320,
    unitCost: 1.15,
    minThreshold: 80,
    location: 'Bin B-12',
    supplier: 'Microchip / LCSC',
    notes: 'Capacitive touch IC for glass touch switch'
  },
  {
    id: 'inv-hlk-5m05',
    name: 'HLK-5M05 AC-DC 220V to 5V 1A Isolated Power Module',
    category: 'Power Modules',
    quantity: 260,
    unitCost: 2.20,
    minThreshold: 60,
    location: 'Bin C-01',
    supplier: 'Hi-Link',
    notes: 'Isolated power module for in-wall switch'
  },
  {
    id: 'inv-relay-16a',
    name: 'HF115F-I / 012-1H3AF (16A 250VAC Relay, 12V Coil)',
    category: 'Relays & Switches',
    quantity: 850,
    unitCost: 0.95,
    minThreshold: 200,
    location: 'Bin D-03',
    supplier: 'Hongfa',
    notes: 'High-current 16A relays for DIN Centralized Board'
  },
  {
    id: 'inv-relay-10a',
    name: 'HF32F-G / 005-HS (10A 250VAC Miniature Relay, 5V Coil)',
    category: 'Relays & Switches',
    quantity: 1200,
    unitCost: 0.65,
    minThreshold: 300,
    location: 'Bin D-04',
    supplier: 'Hongfa',
    notes: 'Sub-miniature relays for 4CH Switch'
  },
  {
    id: 'inv-lan8720',
    name: 'LAN8720A-CP-TR (10/100 Ethernet PHY QFN-24)',
    category: 'Communications',
    quantity: 140,
    unitCost: 1.45,
    minThreshold: 40,
    location: 'Bin B-08',
    supplier: 'Microchip',
    notes: 'Ethernet transceiver for Centralized Board'
  },
  {
    id: 'inv-max485',
    name: 'MAX13487EESA+T (Auto-direction RS485 SOIC-8)',
    category: 'Communications',
    quantity: 220,
    unitCost: 1.30,
    minThreshold: 50,
    location: 'Bin B-09',
    supplier: 'Analog Devices / LCSC',
    notes: 'RS485 transceiver for Modbus RTU'
  },
  {
    id: 'inv-scd40',
    name: 'Sensirion SCD40 Photoacoustic NDIR CO2 Sensor',
    category: 'Sensors / ICs',
    quantity: 65,
    unitCost: 18.50,
    minThreshold: 20,
    location: 'Bin S-01 (ESD Safe)',
    supplier: 'Sensirion',
    notes: 'High precision CO2 sensor module'
  },
  {
    id: 'inv-ld2410c',
    name: 'HLK-LD2410C 24GHz mmWave Human Presence Radar',
    category: 'Sensors / ICs',
    quantity: 110,
    unitCost: 4.80,
    minThreshold: 30,
    location: 'Bin S-04',
    supplier: 'Hi-Link',
    notes: 'Micro-motion presence detector'
  },
  {
    id: 'inv-pcba-4ch',
    name: 'SPX-SW4-V1.2 Raw Printed Circuit Board (2-Layer FR4)',
    category: 'PCBs & Enclosures',
    quantity: 300,
    unitCost: 0.85,
    minThreshold: 100,
    location: 'Rack 1, Shelf B',
    supplier: 'JLCPCB',
    notes: 'Switch mainboard PCB with gold plating'
  },
  {
    id: 'inv-glass-panel',
    name: '3mm White Tempered Glass Touch Front Plate (86x86mm)',
    category: 'PCBs & Enclosures',
    quantity: 240,
    unitCost: 1.75,
    minThreshold: 50,
    location: 'Rack 2, Box G',
    supplier: 'Custom Glass Fabricator',
    notes: 'Silk-screened 4-icon capacitive glass face'
  }
];

export const MASTER_PRICING = [
  {
    id: 'pricing-spx-4ch',
    productName: 'SPX Smart Touch Switch 4CH',
    productCategory: 'smart_switch',
    gangCount: 4,
    relayCount: 4,
    laborCostPerUnit: 2.50,
    scrapContingencyRate: 3.0,
    overheadRate: 5.0,
    targetRetailPrice: 38.00,
    targetWholesalePrice: 24.50,
    currency: 'USD',
    updatedAt: new Date().toISOString(),
    createdBy: 'wrenad24@gmail.com',
    categories: [
      {
        id: 'cat-mcu-power',
        name: 'MCU & Power Supply',
        nameAr: 'المعالج ومصدر التغذية',
        icon: 'Cpu',
        items: [
          { id: 'p-1', name: 'ESP32-WROOM-32D (16MB)', nameAr: 'شريحة المعالج واي فاي وبلوتوث', unitCost: 2.85, quantity: 1, unit: 'pcs' },
          { id: 'p-2', name: 'HLK-5M05 Isolated Power Module', nameAr: 'محول الطاقة المعزول 220V إلى 5V', unitCost: 2.20, quantity: 1, unit: 'pcs' },
          { id: 'p-3', name: 'AMS1117-3.3 LDO Regulator & Filter Caps', nameAr: 'منظم الجهد 3.3V ومكثفات التنعيم', unitCost: 0.35, quantity: 1, unit: 'set' }
        ]
      },
      {
        id: 'cat-relays-touch',
        name: 'Relays & Capacitive Touch',
        nameAr: 'الريليهات وحساس اللمس',
        icon: 'Zap',
        items: [
          { id: 'p-4', name: 'CAP1188 Capacitive Touch IC', nameAr: 'آي سي اللمس السعوي 8 قنوات', unitCost: 1.15, quantity: 1, unit: 'pcs' },
          { id: 'p-5', name: 'Hongfa 10A Sub-miniature Relays', nameAr: 'ريليهات هونغفا 10 أمبير (4 قطع)', unitCost: 0.65, quantity: 4, unit: 'pcs' },
          { id: 'p-6', name: 'Optocouplers & Flyback Protection Diodes', nameAr: 'أوبتوكوبلر وعوازل الإشارات والدايودات', unitCost: 0.60, quantity: 1, unit: 'set' }
        ]
      },
      {
        id: 'cat-mechanical-pcb',
        name: 'PCBA & Mechanical Enclosure',
        nameAr: 'البوردات والهيكل الميكانيكي والزجاج',
        icon: 'Box',
        items: [
          { id: 'p-7', name: '2-Layer FR4 ENIG Gold Plated PCB', nameAr: 'بوردة الدائرة الإلكترونية مطلية ذهب', unitCost: 0.85, quantity: 1, unit: 'pcs' },
          { id: 'p-8', name: '3mm Tempered Silk-screened Glass Panel', nameAr: 'لوح زجاج مقسى 3 ملم مطبوع بالليزر', unitCost: 1.75, quantity: 1, unit: 'pcs' },
          { id: 'p-9', name: 'V0 Fire-Retardant Wall Enclosure & Screws', nameAr: 'هيكل بلاستيكي مقاوم للحريق ومسامير تثبيت', unitCost: 1.10, quantity: 1, unit: 'pcs' },
          { id: 'p-10', name: 'SMT Stencil, Solder Paste & Pick-Place Fee', nameAr: 'تكلفة لحام وتجميع SMT الآلي', unitCost: 0.90, quantity: 1, unit: 'pcs' }
        ]
      }
    ]
  },
  {
    id: 'pricing-spx-central',
    productName: 'SPX Centralized DIN Rail Automation Board',
    productCategory: 'relay_board',
    relayCount: 12,
    laborCostPerUnit: 6.00,
    scrapContingencyRate: 2.5,
    overheadRate: 4.0,
    targetRetailPrice: 145.00,
    targetWholesalePrice: 98.00,
    currency: 'USD',
    updatedAt: new Date().toISOString(),
    createdBy: 'wrenad24@gmail.com',
    categories: [
      {
        id: 'cat-central-core',
        name: 'Core MCU & Industrial Comms',
        nameAr: 'المعالج المركزي والاتصالات الصناعية',
        icon: 'Cpu',
        items: [
          { id: 'c-1', name: 'ESP32-S3-WROOM-1 (16MB Flash, 8MB PSRAM)', nameAr: 'معالج ESP32-S3 عالي الأداء', unitCost: 4.10, quantity: 1, unit: 'pcs' },
          { id: 'c-2', name: 'LAN8720 Ethernet PHY & RJ45 MagJack', nameAr: 'منفذ إيثرنت سلكي معزول 10/100', unitCost: 2.80, quantity: 1, unit: 'set' },
          { id: 'c-3', name: 'Isolated MAX13487 RS485 Modbus Circuit', nameAr: 'دارة RS485 معزولة لبروتوكول Modbus', unitCost: 2.20, quantity: 1, unit: 'set' },
          { id: 'c-4', name: 'DS3231 RTC + CR1220 Battery + Watchdog IC', nameAr: 'ساعة دقيقة مع بطارية ودارة حماية هانج', unitCost: 1.90, quantity: 1, unit: 'set' }
        ]
      },
      {
        id: 'cat-central-relays',
        name: '12x 16A High-Power Relays & Inputs',
        nameAr: 'ريليهات القدرة العالية 16 أمبير والمداخل المعزولة',
        icon: 'Zap',
        items: [
          { id: 'c-5', name: 'Hongfa 16A 250VAC Relays', nameAr: 'ريليهات قدرة 16 أمبير (12 ريليه)', unitCost: 0.95, quantity: 12, unit: 'pcs' },
          { id: 'c-6', name: '12x Opto-isolated Digital Input Subsystem', nameAr: '12 مدخل رقمي معزول ضوئياً', unitCost: 3.60, quantity: 1, unit: 'set' },
          { id: 'c-7', name: 'Heavy Duty Pluggable Terminal Blocks (36-pin)', nameAr: 'روزيتات أطراف سريعة الفك والتركيب صناعية', unitCost: 4.50, quantity: 1, unit: 'set' }
        ]
      },
      {
        id: 'cat-central-enclosure',
        name: 'DIN Rail Enclosure & PCBA',
        nameAr: 'هيكل سكة DIN ريل والبوردة الرئيسية',
        icon: 'Box',
        items: [
          { id: 'c-8', name: '4-Layer 2oz Heavy Copper PCB Board', nameAr: 'بوردة 4 طبقات نحاس سميك لتحمل التيارات', unitCost: 4.20, quantity: 1, unit: 'pcs' },
          { id: 'c-9', name: 'Standard 9-Module DIN Rail Industrial Box', nameAr: 'علبة تابلوه صناعية للتركيب على DIN Rail', unitCost: 5.50, quantity: 1, unit: 'pcs' }
        ]
      }
    ]
  }
];

export const MASTER_KNOWLEDGE = [
  {
    id: 'kb-spx-schematic-guide',
    title: 'SPX Smart Switch 4CH Hardware Design & Clearance Standards',
    category: 'Hardware Specs',
    productModel: 'SPX-SW4',
    content: `## SPX Smart Switch 4CH - Engineering Reference
### 1. High Voltage Isolation
- Primary AC 220V lines must maintain at least 3.5mm creepage/clearance distance to any DC logic traces.
- Optocouplers (PC817C or EL357N) isolate relay driver transistors from MCU GPIOs.
- PCB slotting (milling grooves) of 1.2mm width placed underneath relay contacts.

### 2. Capacitive Touch (CAP1188)
- I2C address configured to 0x29 via strap resistor.
- CS1-CS4 traces routed with ground shielding guards to prevent cross-talk.
- Calibration values saved in ESP32 NVS for zero-drift touch sensitivity over seasonal humidity shifts.

### 3. Power Supply (HLK-5M05)
- Input: 90-264V AC, 50/60Hz.
- Output: 5V DC @ 1A (5W max).
- Standby device consumption: < 0.6W with Wi-Fi active.`,
    tags: ['ESP32', 'Altium', 'Clearance', 'CAP1188', 'HLK-5M05'],
    createdAt: new Date().toISOString()
  },
  {
    id: 'kb-central-board-modbus',
    title: 'SPX Centralized Board - Modbus RTU & RS485 Register Mapping',
    category: 'Firmware Specs',
    productModel: 'SPX-CENTRAL-12',
    content: `## SPX Centralized Automation Board - Modbus Protocol Guide
### Default RS485 Settings:
- Baud Rate: 9600 / 19200 / 115200 (Default: 19200)
- Data bits: 8, Parity: None, Stop bits: 1
- Default Slave Address: 0x01

### Holding Registers (Read / Write Function 03/06/16):
- Address 0x0001: Relay 1-12 bitmask state (Bits 0-11)
- Address 0x0002: Digital Inputs 1-12 bitmask state (Read Only)
- Address 0x0003: System Uptime (Seconds)
- Address 0x0004: Board Temperature (0.1 deg C)
- Address 0x0010: Offline Rule Interlock Flags`,
    tags: ['RS485', 'Modbus', 'ESP32-S3', 'BMS', 'DIN Rail'],
    createdAt: new Date().toISOString()
  }
];

export const MASTER_GTM = {
  technicians: [
    { id: 'tech-1', name: 'Mahmoud El-Sayed', phone: '+20 100 123 4567', region: 'New Cairo & Tagamoa', activePilots: 3, rating: 4.9 },
    { id: 'tech-2', name: 'Hossam Hassan', phone: '+20 111 987 6543', region: 'Sheikh Zayed & 6th October', activePilots: 2, rating: 4.8 },
    { id: 'tech-3', name: 'Karim Adel', phone: '+20 122 456 7890', region: 'Maadi & Heliopolis', activePilots: 1, rating: 5.0 }
  ],
  villas: [
    { id: 'villa-101', name: 'Villa 14B - Lake View (New Cairo)', clientName: 'Dr. Tarek Fouad', unitsInstalled: 14, status: 'Active Pilot', feedback: 'Touch response instantaneous, zero Wi-Fi drops reported.', progress: 100 },
    { id: 'villa-102', name: 'Villa 88 - Allegria (Sheikh Zayed)', clientName: 'Eng. Mostafa Kamal', unitsInstalled: 22, status: 'Hardware Commissioned', feedback: 'Centralized board running Modbus flawlessly with Home Assistant.', progress: 85 },
    { id: 'villa-103', name: 'Smart Penthouse - Mivida', clientName: 'Mrs. Laila Rostom', unitsInstalled: 8, status: 'Testing Phase', feedback: 'Air Quality station and smart switches linked seamlessly.', progress: 70 }
  ]
};

/**
 * Inspects current database state
 */
export async function checkDatabaseState(): Promise<DatabaseStats> {
  try {
    const [pSnap, phSnap, tSnap, uSnap, iSnap, bSnap, prSnap, kbSnap] = await Promise.all([
      getDocs(query(collection(db, 'products'), limit(50))),
      getDocs(query(collection(db, 'phases'), limit(100))),
      getDocs(query(collection(db, 'tasks'), limit(200))),
      getDocs(query(collection(db, 'users'), limit(50))),
      getDocs(query(collection(db, 'inventory'), limit(50))),
      getDocs(query(collection(db, 'boms'), limit(50))),
      getDocs(query(collection(db, 'pricing'), limit(20))),
      getDocs(query(collection(db, 'knowledge_base'), limit(20)))
    ]);

    const productsCount = pSnap.size;
    const phasesCount = phSnap.size;
    const tasksCount = tSnap.size;
    const usersCount = uSnap.size;
    const inventoryCount = iSnap.size;
    const bomsCount = bSnap.size;
    const pricingCount = prSnap.size;
    const knowledgeCount = kbSnap.size;

    const totalRecords = productsCount + phasesCount + tasksCount + usersCount + inventoryCount + bomsCount + pricingCount + knowledgeCount;

    return {
      productsCount,
      phasesCount,
      tasksCount,
      usersCount,
      inventoryCount,
      bomsCount,
      gtmCount: 6,
      reportsCount: 0,
      pricingCount,
      knowledgeCount,
      totalRecords,
      isEmpty: productsCount === 0 && tasksCount === 0
    };
  } catch (err: any) {
    console.error('Error checking database status:', err);
    return {
      productsCount: 0,
      phasesCount: 0,
      tasksCount: 0,
      usersCount: 0,
      inventoryCount: 0,
      bomsCount: 0,
      gtmCount: 0,
      reportsCount: 0,
      pricingCount: 0,
      knowledgeCount: 0,
      totalRecords: 0,
      isEmpty: true
    };
  }
}

/**
 * Restores and seeds the complete database
 */
export async function restoreCompleteDatabase(): Promise<{ success: boolean; message: string; stats: any }> {
  try {
    toast.loading('Restoring and initializing complete database...', { id: 'db-restore' });

    let batch = writeBatch(db);
    let opCount = 0;
    const commitBatchIfNeeded = async () => {
      if (opCount >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        opCount = 0;
      }
    };

    // 1. Seed Users
    for (const u of MASTER_USERS) {
      const uRef = doc(db, 'users', u.uid);
      batch.set(uRef, u, { merge: true });
      opCount++;
    }

    // 2. Seed Products, Phases, and Tasks
    let totalTasks = 0;
    let totalPhases = 0;

    for (const p of MASTER_PRODUCTS) {
      const pRef = doc(db, 'products', p.id);
      batch.set(pRef, {
        name: p.name,
        description: p.description,
        status: p.status,
        imageUrl: p.imageUrl,
        ownerId: p.ownerId,
        updatedAt: new Date().toISOString()
      }, { merge: true });
      opCount++;
      await commitBatchIfNeeded();

      for (const ph of p.phases) {
        totalPhases++;
        const phRef = doc(db, 'phases', ph.id);
        batch.set(phRef, {
          productId: p.id,
          name: ph.name,
          order: ph.order,
          status: ph.status,
          updatedAt: new Date().toISOString()
        }, { merge: true });
        opCount++;
        await commitBatchIfNeeded();

        for (const t of ph.tasks) {
          totalTasks++;
          const tRef = doc(collection(db, 'tasks'));
          batch.set(tRef, {
            phaseId: ph.id,
            productId: p.id,
            title: t.title,
            expectedOutput: t.expectedOutput,
            status: t.status,
            estimatedEffort: t.estimatedEffort || 10,
            dueDate: t.dueDate || new Date().toISOString().split('T')[0],
            assignedTo: 'wrenad-admin-id',
            assignedToName: 'Renad (Admin)',
            assignedToEmail: 'wrenad24@gmail.com',
            createdAt: new Date().toISOString()
          }, { merge: true });
          opCount++;
          await commitBatchIfNeeded();
        }
      }
    }

    // 3. Seed Inventory
    for (const item of MASTER_INVENTORY) {
      const iRef = doc(db, 'inventory', item.id);
      batch.set(iRef, {
        ...item,
        updatedAt: new Date().toISOString()
      }, { merge: true });
      opCount++;
      await commitBatchIfNeeded();
    }

    // 4. Seed Product Pricing
    for (const pr of MASTER_PRICING) {
      const prRef = doc(db, 'pricing', pr.id);
      batch.set(prRef, pr, { merge: true });
      opCount++;
      await commitBatchIfNeeded();
    }

    // 5. Seed Knowledge Base
    for (const kb of MASTER_KNOWLEDGE) {
      const kbRef = doc(db, 'knowledge_base', kb.id);
      batch.set(kbRef, kb, { merge: true });
      opCount++;
      await commitBatchIfNeeded();
    }

    // 6. Seed GTM Data
    for (const tech of MASTER_GTM.technicians) {
      const techRef = doc(db, 'gtm_technicians', tech.id);
      batch.set(techRef, tech, { merge: true });
      opCount++;
      await commitBatchIfNeeded();
    }

    for (const villa of MASTER_GTM.villas) {
      const villaRef = doc(db, 'gtm_villas', villa.id);
      batch.set(villaRef, villa, { merge: true });
      opCount++;
      await commitBatchIfNeeded();
    }

    // 7. Seed System Settings & Activity Logs
    const settingsRef = doc(db, 'settings', 'general');
    batch.set(settingsRef, {
      companyName: 'Smart Pyramids Lab',
      adminEmail: 'wrenad24@gmail.com',
      lastRestoredAt: new Date().toISOString(),
      version: '2.5.0'
    }, { merge: true });
    opCount++;

    const logRef = doc(collection(db, 'activityLogs'));
    batch.set(logRef, {
      type: 'DATABASE_RESTORE',
      userId: 'wrenad-admin-id',
      userName: 'Renad (Admin)',
      userRole: 'admin',
      description: 'Database successfully restored and re-synchronized with master engineering schema.',
      timestamp: new Date().toISOString()
    });
    opCount++;

    if (opCount > 0) {
      await batch.commit();
    }

    // Cache to localStorage for instant offline access
    try {
      localStorage.setItem('sp_db_last_restored', new Date().toISOString());
      localStorage.setItem('sp_cached_products', JSON.stringify(MASTER_PRODUCTS));
      localStorage.setItem('sp_cached_inventory', JSON.stringify(MASTER_INVENTORY));
    } catch {}

    const resultMessage = `Database restored successfully! (${MASTER_PRODUCTS.length} products, ${totalPhases} phases, ${totalTasks} tasks, ${MASTER_INVENTORY.length} inventory items)`;
    toast.success(resultMessage, { id: 'db-restore', duration: 6000 });

    return {
      success: true,
      message: resultMessage,
      stats: {
        products: MASTER_PRODUCTS.length,
        phases: totalPhases,
        tasks: totalTasks,
        inventory: MASTER_INVENTORY.length,
        pricing: MASTER_PRICING.length,
        knowledge: MASTER_KNOWLEDGE.length
      }
    };
  } catch (error: any) {
    console.error('Database restore error:', error);
    toast.error('Error restoring database: ' + (error?.message || error), { id: 'db-restore' });
    return {
      success: false,
      message: error?.message || 'Restore failed',
      stats: null
    };
  }
}
