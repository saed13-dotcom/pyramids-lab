import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, onSnapshot, addDoc, updateDoc, deleteDoc, doc, serverTimestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { ProductPricingModel, PricingCategory, PricingComponentItem } from '../types';
import { 
  Calculator, 
  Plus, 
  Trash2, 
  Edit3, 
  Save, 
  Download, 
  Printer, 
  Sparkles, 
  Layers, 
  Box, 
  Cpu, 
  Package, 
  ShieldCheck, 
  DollarSign, 
  TrendingUp, 
  Settings2, 
  Check, 
  RefreshCw, 
  Copy, 
  PieChart as PieChartIcon, 
  HelpCircle,
  Zap,
  Sliders,
  ChevronDown,
  ChevronUp,
  FileText,
  Eye,
  Wind
} from 'lucide-react';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip as RechartsTooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid, Legend } from 'recharts';
import { motion, AnimatePresence } from 'motion/react';
import toast from 'react-hot-toast';
import { getGeminiClient } from '../lib/gemini';
import { downloadCSVFile } from '../utils/csvExport';

// Category Icon Mapping
const CATEGORY_COLORS: Record<string, string> = {
  pcb: '#3b82f6', // Blue
  enclosure: '#10b981', // Emerald
  faceplate: '#8b5cf6', // Purple
  packaging: '#f59e0b', // Amber
  electronics: '#ef4444', // Red/Rose
  labor: '#06b6d4', // Cyan
};

const DEFAULT_EXCHANGE_RATE_EGP = 50.0; // 1 USD = 50 EGP

// Initial Default Smart Switch Generator
function generateSmartSwitchBOM(gangs: number): PricingCategory[] {
  return [
    {
      id: 'pcb',
      name: 'PCB & Surface Mount Assembly',
      nameAr: 'اللوحة المطبوعة والتجميع (PCB & SMT)',
      icon: 'Layers',
      items: [
        { id: 'pcb_base', name: '2-Layer FR4 Glass Fiber Board (2 Boards, Total 150x110mm)', nameAr: 'لوحة FR4 لوحتين، إجمالي الأبعاد 150×110 مم', unitCost: 1.65, quantity: 1, unit: 'pcs', notes: '2-Layer FR4 1.6mm 1oz Copper' },
        { id: 'smt_fee', name: 'SMT Placement & Stencil Fee', nameAr: 'تكلفة تركيب المكونات بالسطح والستنسل', unitCost: 0.45, quantity: 1, unit: 'pcs', notes: 'Automated Pick & Place' },
        { id: 'dip_soldering', name: 'DIP Through-Hole Manual Assembly', nameAr: 'لحام العناصر اليدوية (Relays & Terminals)', unitCost: 0.20, quantity: 1, unit: 'pcs' },
      ]
    },
    {
      id: 'enclosure',
      name: 'Enclosure & Plastic Shell',
      nameAr: 'الهيكل والغطاء البلاستيكي (Enclosure)',
      icon: 'Box',
      items: [
        { id: 'enc_main', name: 'V0 Fireproof ABS Main Outer Housing', nameAr: 'الهيكل الخارجي البلاستيكي المقاوم للحرارة ABS V0', unitCost: 1.10, quantity: 1, unit: 'pcs' },
        { id: 'enc_back', name: 'Back Mounting Shell & Terminal Cover', nameAr: 'الغطاء الخلفي وحامي الأسلاك', unitCost: 0.60, quantity: 1, unit: 'pcs' },
        { id: 'light_pipes', name: 'Acrylic LED Light Guides / Diffusers', nameAr: 'مشتت الإضاءة والأكريليك للمؤشرات', unitCost: 0.15, quantity: gangs, unit: 'pcs' },
      ]
    },
    {
      id: 'faceplate',
      name: 'Faceplate & Touch Layer',
      nameAr: 'واجهة اللمس واللوح الزجاجي (Faceplate)',
      icon: 'ShieldCheck',
      items: [
        { id: 'glass_panel', name: `Tempered Glass Touch Panel (${gangs} Gang Cutouts)`, nameAr: `لوح زجاجي معالج ضد الخدش (${gangs} خط لللمس)`, unitCost: 1.20 + (gangs - 1) * 0.35, quantity: 1, unit: 'pcs' },
        { id: 'touch_sensor', name: 'Capacitive Touch Key Film / Springs', nameAr: 'حساسات اللمس السعوية والزنبرك', unitCost: 0.35, quantity: gangs, unit: 'pcs' },
        { id: 'gasket', name: '3M Adhesive Waterproof Foam Gasket', nameAr: 'شريط لاصق وعازل للماء 3M', unitCost: 0.25, quantity: 1, unit: 'pcs' },
      ]
    },
    {
      id: 'packaging',
      name: 'Packaging & User Guide',
      nameAr: 'التعبئة والتغليف (Packaging)',
      icon: 'Package',
      items: [
        { id: 'retail_box', name: 'Color Printed Retail Gift Box', nameAr: 'علبة المنتَج الملونة المطبوعة', unitCost: 0.55, quantity: 1, unit: 'pcs' },
        { id: 'inner_tray', name: 'EVA Foam Protective Tray Insert', nameAr: 'حامي الإسفنج الداخلي', unitCost: 0.30, quantity: 1, unit: 'pcs' },
        { id: 'user_manual', name: 'User Manual Booklet & Screw Pack', nameAr: 'كتيب الإرشادات + مسامير التثبيت', unitCost: 0.25, quantity: 1, unit: 'set' },
        { id: 'master_carton', name: 'Master Shipping Box Pro-rated Share', nameAr: 'حصة الكرتونة الشاحنة الخارجية', unitCost: 0.10, quantity: 1, unit: 'pcs' },
      ]
    },
    {
      id: 'electronics',
      name: 'Relays & Core Electronics',
      nameAr: 'المرحلات والمكونات الإلكترونية (Relays & Electronics)',
      icon: 'Cpu',
      items: [
        { id: 'relays', name: '16A Latching/Power Relay (High Inrush)', nameAr: 'ريلاي كهربائي 16 أمبير High Inrush', unitCost: 0.70, quantity: gangs, unit: 'pcs' },
        { id: 'mcu_module', name: 'Wi-Fi + BLE Smart Microcontroller Module (ESP32/Tuya)', nameAr: 'وحدة التحكم الذكية واي فاي وبلوتوث (ESP32/Tuya)', unitCost: 1.85, quantity: 1, unit: 'pcs' },
        { id: 'power_supply', name: 'AC-DC Isolated Power Converter (5V/1A HLK)', nameAr: 'محول الطاقة المعزول AC-DC 5V', unitCost: 1.40, quantity: 1, unit: 'pcs' },
        { id: 'touch_ic', name: 'Capacitive Touch IC Controller', nameAr: 'آيسي متحكم أزرار اللمس', unitCost: 0.45, quantity: 1, unit: 'pcs' },
        { id: 'terminals', name: 'Screw Terminal Block Connector', nameAr: 'روزيتة توصيل الأسلاك اللولبية', unitCost: 0.15, quantity: gangs + 2, unit: 'pins' },
        { id: 'protection', name: 'Fuse + Varistor MOV Overvoltage Protection', nameAr: 'فيوز وحماية الفاريستور ضد ارتفاع الجهد', unitCost: 0.35, quantity: 1, unit: 'set' },
      ]
    },
    {
      id: 'labor',
      name: 'Manufacturing & QC Testing',
      nameAr: 'التجميع واختبار الجودة (Labor & QC)',
      icon: 'Settings2',
      items: [
        { id: 'assembly_labor', name: 'Final Hardware Assembly Labor', nameAr: 'عمالة التجميع النهائي والربط', unitCost: 0.75, quantity: 1, unit: 'unit' },
        { id: 'flash_test', name: 'Firmware Flashing & Functional Load Test', nameAr: 'برمجة السوفتوير واختبار الحمل الفعلي', unitCost: 0.40, quantity: 1, unit: 'unit' },
      ]
    }
  ];
}

// Initial Default Relay Board Generator
function generateRelayBoardBOM(relayCount: number): PricingCategory[] {
  return [
    {
      id: 'pcb',
      name: 'PCB & Surface Mount Assembly',
      nameAr: 'اللوحة المطبوعة والتجميع (PCB & SMT)',
      icon: 'Layers',
      items: [
        { id: 'pcb_board', name: `Heavy Copper 2oz FR4 Relay Board (${relayCount} Channels)`, nameAr: `لوحة دائرية سميكةالنحاس (${relayCount} قنوات)`, unitCost: 0.80 + (relayCount * 0.25), quantity: 1, unit: 'pcs' },
        { id: 'smt_assembly', name: 'SMT Stencil & Pick-and-Place Assembly', nameAr: 'تجميع SMT والستنسل للوحة', unitCost: 0.50 + (relayCount * 0.08), quantity: 1, unit: 'pcs' },
      ]
    },
    {
      id: 'enclosure',
      name: 'Enclosure & Mounting Housing',
      nameAr: 'الهيكل وتثبيت DIN Rail (Enclosure)',
      icon: 'Box',
      items: [
        { id: 'din_housing', name: `DIN-Rail Mount Base Case & Protective Cover`, nameAr: `قاعدة تثبيت على مجرى DIN-Rail مع الغطاء`, unitCost: 1.50 + (relayCount * 0.20), quantity: 1, unit: 'pcs' },
      ]
    },
    {
      id: 'faceplate',
      name: 'Labeling & Status Indicators',
      nameAr: 'الملصقات ومؤشرات الحالة (Faceplate & Labeling)',
      icon: 'ShieldCheck',
      items: [
        { id: 'label_overlay', name: 'Terminal Label Overlay & Diagram Sheet', nameAr: 'ملصق التخطيط وتوضيح المنافذ والطرفيات', unitCost: 0.35, quantity: 1, unit: 'pcs' },
      ]
    },
    {
      id: 'packaging',
      name: 'Protective Packaging',
      nameAr: 'التعبئة والتغليف (Packaging)',
      icon: 'Package',
      items: [
        { id: 'esd_bag', name: 'Anti-Static ESD Bag & Cardboard Box', nameAr: 'كيس مضاد للكهرباء الاستاتيكية مع العلبة', unitCost: 0.65, quantity: 1, unit: 'set' },
      ]
    },
    {
      id: 'electronics',
      name: 'Relays & Driver Isolation',
      nameAr: 'المرحلات وعزل القيادة (Relays & Drivers)',
      icon: 'Cpu',
      items: [
        { id: 'relays_item', name: '10A/16A Isolated Relays with Status LEDs', nameAr: `مرحلات معزولة 10A/16A مع لمبات LED`, unitCost: 0.65, quantity: relayCount, unit: 'pcs' },
        { id: 'optocouplers', name: 'Optocoupler High-Voltage Isolation (PC817)', nameAr: 'عوازل ضوئية للجهد العالي PC817', unitCost: 0.12, quantity: relayCount, unit: 'pcs' },
        { id: 'transistor_drivers', name: 'Transistor / Darlington Relay Drivers', nameAr: 'ترانزستورات تشغيل المرحلات', unitCost: 0.08, quantity: relayCount, unit: 'pcs' },
        { id: 'screw_terminals', name: '3-Pin High Current Screw Terminals', nameAr: 'ترمينال لولبي 3 منافذ للتيار العالي', unitCost: 0.20, quantity: relayCount, unit: 'pcs' },
        { id: 'power_module', name: 'Step-Down Power Converter (12V/5V)', nameAr: 'دائرة خفض الجهد والتنظيم 12V/5V', unitCost: 1.25, quantity: 1, unit: 'pcs' },
      ]
    },
    {
      id: 'labor',
      name: 'Manufacturing & Testing',
      nameAr: 'التجميع واختبار العزل',
      icon: 'Settings2',
      items: [
        { id: 'lab_assembly', name: 'Board Soldering & Mechanical Assembly', nameAr: 'اللحام وتجميع الأجزاء الميكانيكية', unitCost: 0.60 + (relayCount * 0.10), quantity: 1, unit: 'unit' },
        { id: 'relay_test', name: 'High-Voltage Insulation & Relay Burn-In Test', nameAr: 'اختبار العزل والتحمل تحت أقصى جهد', unitCost: 0.35, quantity: 1, unit: 'unit' },
      ]
    }
  ];
}

// Initial Default Air Quality BOM Generator
function generateAirQualityBOM(): PricingCategory[] {
  return [
    {
      id: 'pcb',
      name: 'PCB & Surface Mount Assembly',
      nameAr: 'اللوحة المطبوعة والتجميع (PCB & SMT)',
      icon: 'Layers',
      items: [
        { id: 'aq_pcb', name: '4-Layer Impedance Controlled FR4 PCB', nameAr: 'لوحة مطبوعة 4 طبقات FR4 مع ضبط المقاومة', unitCost: 1.45, quantity: 1, unit: 'pcs', notes: 'FR4 TG150, 1.6mm' },
        { id: 'aq_smt', name: 'Precision SMT Stencil & Placement Service', nameAr: 'تجميع SMT عالي الدقة وتركيب العناصر السطحية', unitCost: 0.65, quantity: 1, unit: 'pcs' },
        { id: 'aq_hand_soldering', name: 'Manual Through-Hole Soldering (Connectors & Sensors)', nameAr: 'اللحام اليدوي للمنافذ وحساسات الاستشعار', unitCost: 0.35, quantity: 1, unit: 'pcs' }
      ]
    },
    {
      id: 'enclosure',
      name: 'Enclosure & Ventilation Housing',
      nameAr: 'الهيكل وممرات التهوية (Enclosure)',
      icon: 'Box',
      items: [
        { id: 'aq_case', name: 'ABS V0 Wall-Mount Case with Passive Vent Chimneys', nameAr: 'علبة ABS V0 مقاومة للحرائق بفتحات تهوية طبيعية', unitCost: 1.80, quantity: 1, unit: 'pcs' },
        { id: 'aq_brackets', name: 'Screw Mounting Bracket & Wall Plug Pack', nameAr: 'قاعدة تثبيت حائطية مع مجموعة مسامير وفلاشر', unitCost: 0.30, quantity: 1, unit: 'set' }
      ]
    },
    {
      id: 'faceplate',
      name: 'Display Cover & Front Finish',
      nameAr: 'شاشة العرض والطبقة الأمامية',
      icon: 'ShieldCheck',
      items: [
        { id: 'aq_screen_glass', name: 'Acrylic Display Window & Screen Bezel', nameAr: 'نافذة أكريليك لحماية شاشة العرض والفلتر', unitCost: 0.55, quantity: 1, unit: 'pcs' }
      ]
    },
    {
      id: 'packaging',
      name: 'Packaging & Documentation',
      nameAr: 'التعبئة والتغليف (Packaging)',
      icon: 'Package',
      items: [
        { id: 'aq_giftbox', name: 'Premium Eco-friendly Kraft Product Box', nameAr: 'علبة منتج فاخرة من ورق كرافت البيئي المعاد تدويره', unitCost: 0.75, quantity: 1, unit: 'pcs' },
        { id: 'aq_insert', name: 'Molded Pulp Cushion Insert Protection', nameAr: 'قالب ورقي داخلي مضغوط لحماية الحساس', unitCost: 0.40, quantity: 1, unit: 'pcs' },
        { id: 'aq_manual', name: 'Detailed Technical User Manual & Calib Certificate', nameAr: 'دليل المستخدم الفني + شهادة المعايرة وضبط الجودة', unitCost: 0.30, quantity: 1, unit: 'pcs' }
      ]
    },
    {
      id: 'electronics',
      name: 'High-Precision Sensors & Core Electronics',
      nameAr: 'المستشعرات الدقيقة والمكونات الإلكترونية',
      icon: 'Cpu',
      items: [
        { id: 'aq_co2_sensor', name: 'SCD30/MH-Z19 NDIR CO2 Optical Sensor', nameAr: 'مستشعر ثاني أكسيد الكربون البصري NDIR SCD30', unitCost: 18.50, quantity: 1, unit: 'pcs' },
        { id: 'aq_pm_sensor', name: 'Laser PM2.5/PM10 Particulate Matter Sensor', nameAr: 'مستشعر الغبار والأتربة الليزري PM2.5', unitCost: 9.20, quantity: 1, unit: 'pcs' },
        { id: 'aq_mox_voc', name: 'SGP40 MOX TVOC & eCO2 Gas Sensor', nameAr: 'مستشعر الغازات السامة والمركبات العضوية SGP40', unitCost: 4.80, quantity: 1, unit: 'pcs' },
        { id: 'aq_sht_temp', name: 'SHT31 Digital High-Accuracy Temp & Humidity Sensor', nameAr: 'مستشعر حرارة ورطوبة رقمي عالي الدقة SHT31', unitCost: 1.65, quantity: 1, unit: 'pcs' },
        { id: 'aq_esp32', name: 'ESP32-WROOM-32E Wi-Fi + BLE Microcontroller', nameAr: 'متحكم ESP32-WROOM-32E الذكي واي فاي وبلوتوث', unitCost: 1.85, quantity: 1, unit: 'pcs' },
        { id: 'aq_isolated_rs485', name: 'Galvanically Isolated RS485 Modbus Transceiver Stage', nameAr: 'مرحلة إرسال واستقبال RS485 المعزولة كهربائياً', unitCost: 1.50, quantity: 1, unit: 'pcs' },
        { id: 'aq_buck_power', name: 'Wide Input DC Buck Regulator Converter (9V-30V to 5V)', nameAr: 'منظم جهد عريض الدخل ومخفض جهد من 9-30V لـ 5V', unitCost: 1.35, quantity: 1, unit: 'pcs' },
        { id: 'aq_oled_display', name: '0.96 inch I2C OLED Telemetry Status Screen', nameAr: 'شاشة عرض الحالة والبيانات OLED 0.96 بوصة I2C', unitCost: 1.60, quantity: 1, unit: 'pcs' },
        { id: 'aq_terminals', name: '4-Pin Heavy-duty Industrial Screw Terminals', nameAr: 'روزيتة لولبية صناعية متينة 4 منافذ', unitCost: 0.25, quantity: 1, unit: 'pcs' },
        { id: 'aq_protection', name: 'Surge TVS Diodes & Resettable PTC Overcurrent Protection', nameAr: 'حماية إلكترونية متطورة وصمام ثنائي للجهد العابر TVS', unitCost: 0.45, quantity: 1, unit: 'pcs' }
      ]
    },
    {
      id: 'labor',
      name: 'Calibration & Testing',
      nameAr: 'المعايرة واختبارات غرف الغاز',
      icon: 'Settings2',
      items: [
        { id: 'aq_chamber_calib', name: 'Automated Multi-point Gas Chamber Calibration', nameAr: 'معايرة تلقائية في غرف الغاز المختبرية', unitCost: 1.20, quantity: 1, unit: 'unit' },
        { id: 'aq_final_assembly', name: 'Hardware Assembly & Thermal Cutout Inspection', nameAr: 'التجميع الميكانيكي وفحص عزل مستشعر الحرارة', unitCost: 0.80, quantity: 1, unit: 'unit' },
        { id: 'aq_functional_test', name: 'Firmware Flash & Dual Telemetry Dispatch Verification', nameAr: 'برمجة السوفتوير والتحقق من بروتوكول Modbus & MQTT', unitCost: 0.50, quantity: 1, unit: 'unit' }
      ]
    }
  ];
}

// Initial Default Human Presence Sensor BOM Generator
function generateHumanPresenceBOM(): PricingCategory[] {
  return [
    {
      id: 'pcb',
      name: 'PCB & Surface Mount Assembly',
      nameAr: 'اللوحة المطبوعة والتجميع (PCB & SMT)',
      icon: 'Layers',
      items: [
        { id: 'hp_pcb', name: 'RF Optimized 4-Layer FR4 Glass Fiber Board', nameAr: 'لوحة مطبوعة 4 طبقات FR4 محسنة للترددات الرادارية', unitCost: 1.35, quantity: 1, unit: 'pcs', notes: 'FR4 1.6mm, 1oz Copper' },
        { id: 'hp_smt', name: 'SMT Stencil & Automated High-speed Assembly', nameAr: 'تكلفة الستنسل والتجميع الآلي السريع للمكونات', unitCost: 0.55, quantity: 1, unit: 'pcs' },
        { id: 'hp_dip', name: 'Manual Lead-free Dip Assembly & Terminals Soldering', nameAr: 'اللحام اليدوي الخالي من الرصاص للمنافذ والطرفيات', unitCost: 0.25, quantity: 1, unit: 'pcs' }
      ]
    },
    {
      id: 'enclosure',
      name: 'RF Transparent Enclosure',
      nameAr: 'الهيكل الخارجي الشفاف لموجات الرادار (Enclosure)',
      icon: 'Box',
      items: [
        { id: 'hp_case', name: 'RF-Transparent Anti-UV ABS Ceiling/Wall Mount Case', nameAr: 'هيكل ABS مقاوم للأشعة فوق البنفسجية ومنفذ لموجات الرادار', unitCost: 1.40, quantity: 1, unit: 'pcs' },
        { id: 'hp_lens_bezel', name: 'Snap-Fit PIR Fresnel Lens Bezel Front Cover', nameAr: 'إطار تثبيت عدسة فرينل لمستشعر الحركة PIR', unitCost: 0.45, quantity: 1, unit: 'pcs' },
        { id: 'hp_bracket', name: '360 Degree Adjustable Joint Bracket Mount', nameAr: 'ذراع تثبيت وتوجيه قابل للدوران 360 درجة', unitCost: 0.65, quantity: 1, unit: 'pcs' }
      ]
    },
    {
      id: 'faceplate',
      name: 'Fresnel Optics Layer',
      nameAr: 'العدسة البصرية لمستشعر PIR (Fresnel Lens)',
      icon: 'ShieldCheck',
      items: [
        { id: 'hp_fresnel', name: 'High-density Polyethylene (HDPE) Fresnel Lens flat/dome', nameAr: 'عدسة فرينل بصرية من البولي إيثيلين عالي الكثافة', unitCost: 0.50, quantity: 1, unit: 'pcs' }
      ]
    },
    {
      id: 'packaging',
      name: 'Packaging & Accessories',
      nameAr: 'التعبئة والتغليف والملحقات (Packaging)',
      icon: 'Package',
      items: [
        { id: 'hp_box', name: 'Custom Glossy Brand Cardboard Retail Box', nameAr: 'علبة المنتَج اللامعة الملونة والمطبوعة للهوية التجارية', unitCost: 0.60, quantity: 1, unit: 'pcs' },
        { id: 'hp_tray', name: 'Anti-Static Molded Recycled Paper Tray Insert', nameAr: 'حامل كرتوني داخلي معاد تدويره مضاد للاستاتيكية', unitCost: 0.25, quantity: 1, unit: 'pcs' },
        { id: 'hp_kit', name: 'Quick Install Guide & Wall Mounting Screws Kit', nameAr: 'كتيب إرشادات التركيب السريع + البراغي والفيشر', unitCost: 0.20, quantity: 1, unit: 'set' }
      ]
    },
    {
      id: 'electronics',
      name: 'mmWave Radar & Fusion Sensor Suite',
      nameAr: 'حساس الرادار ودوائر الدمج المتقدمة',
      icon: 'Cpu',
      items: [
        { id: 'hp_radar_module', name: '24GHz FMCW mmWave Radar Transceiver Module', nameAr: 'وحدة الرادار الرادارية FMCW 24 جيجاهرتز للاستشعار الدقيق', unitCost: 6.80, quantity: 1, unit: 'pcs' },
        { id: 'hp_pir_sensor', name: 'Dual-Element High-Sensitivity Analog PIR Sensor', nameAr: 'حساس حركة PIR ثنائي العناصر عالي الاستجابة والتحسس', unitCost: 0.75, quantity: 1, unit: 'pcs' },
        { id: 'hp_pir_ic', name: 'Analog PIR Signal Conditioner Amplifier IC', nameAr: 'آيسي قيادة وتكبير إشارة حساس الحركة PIR', unitCost: 0.30, quantity: 1, unit: 'pcs' },
        { id: 'hp_esp32_mcu', name: 'ESP32 Wi-Fi + BLE Dual Core SoC Chip with Antenna', nameAr: 'متحكم ثنائي النواة ESP32 مع هوائي الـ Wi-Fi والـ BLE', unitCost: 1.85, quantity: 1, unit: 'pcs' },
        { id: 'hp_lux_sensor', name: 'Digital Ambient Light Sensor (LUX) for Automation', nameAr: 'حساس الإضاءة المحيطة الرقمي LUX للتحكم الذكي بالإضاءة', unitCost: 0.40, quantity: 1, unit: 'pcs' },
        { id: 'hp_rs485', name: 'Industrial RS485 Modbus RTU Half-Duplex Transceiver', nameAr: 'شريحة إرسال واستقبال بروتوكول RS485 الصناعي النصفي', unitCost: 0.90, quantity: 1, unit: 'pcs' },
        { id: 'hp_ldo', name: 'Ultra-low Noise 3.3V RF-Stage LDO Voltage Regulator', nameAr: 'منظم جهد خافض 3.3V منخفض الضوضاء جداً للمرحلة الرادارية', unitCost: 0.45, quantity: 1, unit: 'pcs' },
        { id: 'hp_power_in', name: '9V-24V Wide Range DC Input Power Terminals Pack', nameAr: 'منافذ روزيتة لدخل الكهرباء العريض 9V-24V DC', unitCost: 0.20, quantity: 1, unit: 'pcs' },
        { id: 'hp_surge_esd', name: 'Full Surge Varistors & RS485 Line TVS Diode Array', nameAr: 'حماية كاملة من الكهرباء الساكنة والصدمات TVS & MOV', unitCost: 0.40, quantity: 1, unit: 'pcs' }
      ]
    },
    {
      id: 'labor',
      name: 'Field Calib & Quality Control',
      nameAr: 'الاختبار الميداني وضبط الجودة والبرمجة',
      icon: 'Settings2',
      items: [
        { id: 'hp_tuning', name: 'Micro-motion Breathing Presence Field Tuning & Calibration', nameAr: 'برمجة ومعايرة عتبات التحسس والتنفس والحركة الدقيقة', unitCost: 0.95, quantity: 1, unit: 'unit' },
        { id: 'hp_flash_test', name: 'Fusion Algorithm Flash & Functional Performance EOL Test', nameAr: 'برمجة خوارزميات الدمج وفحص الأداء النهائي للمنتج', unitCost: 0.45, quantity: 1, unit: 'unit' }
      ]
    }
  ];
}

export default function ProductPricing({ embedded = false }: { embedded?: boolean }) {
  const { profile, isAdmin, isHardware } = useAuth();
  const canEdit = isAdmin;

  // Saved Firestore Pricing Models
  const [savedModels, setSavedModels] = useState<ProductPricingModel[]>([]);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);

  // Current Working Config State
  const [productCategory, setProductCategory] = useState<'smart_switch' | 'relay_board' | 'smart_plug' | 'sensor_node' | 'custom'>('smart_switch');
  const [productName, setProductName] = useState('Smart Touch Switch (3 Gang)');
  const [gangCount, setGangCount] = useState<number>(3);
  const [relayCount, setRelayCount] = useState<number>(4);
  const [currency, setCurrency] = useState<'USD' | 'EGP'>('USD');
  const [exchangeRate, setExchangeRate] = useState<number>(DEFAULT_EXCHANGE_RATE_EGP);

  // BOM Categories Array
  const [categories, setCategories] = useState<PricingCategory[]>(() => generateSmartSwitchBOM(3));

  // Overhead & Financial Margins
  const [scrapRate, setScrapRate] = useState<number>(3); // 3%
  const [overheadRate, setOverheadRate] = useState<number>(5); // 5%
  const [laborCostPerUnit, setLaborCostPerUnit] = useState<number>(0.0);
  const [marginWholesale, setMarginWholesale] = useState<number>(35); // 35% margin
  const [marginRetail, setMarginRetail] = useState<number>(65); // 65% margin

  // Batch Scale Simulator
  const [batchSize, setBatchSize] = useState<number>(500);

  // UI state
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({
    pcb: true,
    enclosure: true,
    faceplate: true,
    packaging: true,
    electronics: true,
    labor: true
  });
  const [isSaving, setIsSaving] = useState(false);
  const [isAiOptimizing, setIsAiOptimizing] = useState(false);
  const [aiSuggestions, setAiSuggestions] = useState<string | null>(null);

  // Modal for editing/adding item
  const [editingItemModal, setEditingItemModal] = useState<{ categoryId: string; item?: PricingComponentItem } | null>(null);
  const [newItemName, setNewItemName] = useState('');
  const [newItemNameAr, setNewItemNameAr] = useState('');
  const [newItemCost, setNewItemCost] = useState(0);
  const [newItemQty, setNewItemQty] = useState(1);
  const [newItemUnit, setNewItemUnit] = useState('pcs');

  // Load Firestore Pricing Models
  useEffect(() => {
    const q = query(collection(db, 'productPricings'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const docs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as ProductPricingModel));
      setSavedModels(docs);
    }, (error) => {
      console.error('ProductPricing listener error:', error);
    });

    return () => unsubscribe();
  }, []);

  // Handle Switch Gang or Category Change
  const handleCategorySwitch = (cat: 'smart_switch' | 'relay_board' | 'smart_plug' | 'sensor_node' | 'custom') => {
    setProductCategory(cat);
    setAiSuggestions(null);
    if (cat === 'smart_switch') {
      setProductName(`Smart Touch Switch (${gangCount} Gang)`);
      setCategories(generateSmartSwitchBOM(gangCount));
    } else if (cat === 'relay_board') {
      setProductName(`Smart Relay Board (${relayCount} Channels)`);
      setCategories(generateRelayBoardBOM(relayCount));
    } else if (cat === 'sensor_node') {
      setProductName('Air Quality Sensor (CO2/VOC/PM2.5/Temp/Hum) (RS485 & Wi-Fi)');
      setCategories(generateAirQualityBOM());
    } else if (cat === 'smart_plug') {
      setProductName('Human Presence Sensor (RS485 & Wi-Fi)');
      setCategories(generateHumanPresenceBOM());
    } else {
      setProductName('Custom Smart Hardware Module');
      setCategories([
        {
          id: 'pcb',
          name: 'PCB & Surface Mount Assembly',
          nameAr: 'اللوحة المطبوعة والتجميع (PCB & SMT)',
          icon: 'Layers',
          items: []
        },
        {
          id: 'enclosure',
          name: 'Enclosure & Plastic Shell',
          nameAr: 'الهيكل والغطاء البلاستيكي (Enclosure)',
          icon: 'Box',
          items: []
        },
        {
          id: 'faceplate',
          name: 'Faceplate & Touch Layer',
          nameAr: 'واجهة اللمس واللوح الزجاجي (Faceplate)',
          icon: 'ShieldCheck',
          items: []
        },
        {
          id: 'packaging',
          name: 'Packaging & User Guide',
          nameAr: 'التعبئة والتغليف (Packaging)',
          icon: 'Package',
          items: []
        },
        {
          id: 'electronics',
          name: 'Relays & Core Electronics',
          nameAr: 'المرحلات والمكونات الإلكترونية',
          icon: 'Cpu',
          items: []
        },
        {
          id: 'labor',
          name: 'Manufacturing & QC Testing',
          nameAr: 'التجميع واختبار الجودة (Labor & QC)',
          icon: 'Settings2',
          items: []
        }
      ]);
    }
  };

  const handleGangChange = (newGangs: number) => {
    setGangCount(newGangs);
    if (productCategory === 'smart_switch') {
      setProductName(`Smart Touch Switch (${newGangs} Gang)`);
      setCategories(generateSmartSwitchBOM(newGangs));
    }
  };

  const handleRelayCountChange = (newRelays: number) => {
    setRelayCount(newRelays);
    if (productCategory === 'relay_board') {
      setProductName(`Smart Relay Board (${newRelays} Channels)`);
      setCategories(generateRelayBoardBOM(newRelays));
    }
  };

  // Calculations
  const categoryTotals = useMemo(() => {
    return categories.map(cat => {
      const total = cat.items.reduce((sum, item) => sum + (item.unitCost * item.quantity), 0);
      return {
        id: cat.id,
        name: cat.name,
        nameAr: cat.nameAr,
        totalUSD: total,
      };
    });
  }, [categories]);

  const rawBOMTotalUSD = useMemo(() => {
    return categoryTotals.reduce((sum, c) => sum + c.totalUSD, 0);
  }, [categoryTotals]);

  const scrapCostUSD = useMemo(() => (rawBOMTotalUSD * (scrapRate / 100)), [rawBOMTotalUSD, scrapRate]);
  const overheadCostUSD = useMemo(() => (rawBOMTotalUSD * (overheadRate / 100)), [rawBOMTotalUSD, overheadRate]);

  // Final Single Unit COGS
  const totalUnitCostUSD = useMemo(() => {
    return rawBOMTotalUSD + scrapCostUSD + overheadCostUSD + laborCostPerUnit;
  }, [rawBOMTotalUSD, scrapCostUSD, overheadCostUSD, laborCostPerUnit]);

  // Currency multiplier
  const mult = currency === 'EGP' ? exchangeRate : 1.0;
  const currSymbol = currency === 'EGP' ? 'EGP ' : '$';

  // Target Wholesale & Retail Calculation
  const wholesalePriceUSD = useMemo(() => totalUnitCostUSD / (1 - (marginWholesale / 100)), [totalUnitCostUSD, marginWholesale]);
  const retailPriceUSD = useMemo(() => totalUnitCostUSD / (1 - (marginRetail / 100)), [totalUnitCostUSD, marginRetail]);

  // Batch Discounts (Economy of scale)
  const getBatchUnitCost = (quantity: number) => {
    let scaleDiscount = 0;
    if (quantity >= 5000) scaleDiscount = 0.22; // 22% off BOM
    else if (quantity >= 1000) scaleDiscount = 0.15; // 15% off BOM
    else if (quantity >= 500) scaleDiscount = 0.08; // 8% off BOM
    else if (quantity >= 100) scaleDiscount = 0.04; // 4% off BOM

    const discountedBOM = rawBOMTotalUSD * (1 - scaleDiscount);
    const sCost = discountedBOM * (scrapRate / 100);
    const oCost = discountedBOM * (overheadRate / 100);
    return discountedBOM + sCost + oCost + (laborCostPerUnit * 0.85); // 15% labor efficiency at scale
  };

  const batchUnitCostUSD = getBatchUnitCost(batchSize);
  const totalBatchCostUSD = batchUnitCostUSD * batchSize;
  const totalBatchWholesaleRevenueUSD = wholesalePriceUSD * batchSize;
  const totalBatchRetailRevenueUSD = retailPriceUSD * batchSize;
  const totalBatchWholesaleProfitUSD = totalBatchWholesaleRevenueUSD - totalBatchCostUSD;

  // Chart Data
  const pieChartData = useMemo(() => {
    return categoryTotals.map(c => ({
      name: c.name,
      value: Number((c.totalUSD * mult).toFixed(2)),
      color: CATEGORY_COLORS[c.id] || '#64748b'
    })).filter(c => c.value > 0);
  }, [categoryTotals, mult]);

  const barChartData = useMemo(() => {
    return [
      { name: '1 Unit (Sample)', UnitCost: Number((totalUnitCostUSD * mult).toFixed(2)), Wholesale: Number((wholesalePriceUSD * mult).toFixed(2)), Retail: Number((retailPriceUSD * mult).toFixed(2)) },
      { name: '100 Units', UnitCost: Number((getBatchUnitCost(100) * mult).toFixed(2)), Wholesale: Number((wholesalePriceUSD * mult).toFixed(2)), Retail: Number((retailPriceUSD * mult).toFixed(2)) },
      { name: '500 Units', UnitCost: Number((getBatchUnitCost(500) * mult).toFixed(2)), Wholesale: Number((wholesalePriceUSD * mult).toFixed(2)), Retail: Number((retailPriceUSD * mult).toFixed(2)) },
      { name: '1,000 Units', UnitCost: Number((getBatchUnitCost(1000) * mult).toFixed(2)), Wholesale: Number((wholesalePriceUSD * mult).toFixed(2)), Retail: Number((retailPriceUSD * mult).toFixed(2)) },
      { name: '5,000 Units', UnitCost: Number((getBatchUnitCost(5000) * mult).toFixed(2)), Wholesale: Number((wholesalePriceUSD * mult).toFixed(2)), Retail: Number((retailPriceUSD * mult).toFixed(2)) },
    ];
  }, [totalUnitCostUSD, wholesalePriceUSD, retailPriceUSD, mult]);

  // Edit / Update Item
  const handleUpdateItemValue = (catId: string, itemId: string, field: 'unitCost' | 'quantity', val: number) => {
    setCategories(prev => prev.map(cat => {
      if (cat.id !== catId) return cat;
      return {
        ...cat,
        items: cat.items.map(item => {
          if (item.id !== itemId) return item;
          return { ...item, [field]: Math.max(0, val) };
        })
      };
    }));
  };

  const handleDeleteItem = (catId: string, itemId: string) => {
    setCategories(prev => prev.map(cat => {
      if (cat.id !== catId) return cat;
      return {
        ...cat,
        items: cat.items.filter(item => item.id !== itemId)
      };
    }));
    toast.success('Component removed from cost breakdown');
  };

  const handleOpenAddItemModal = (catId: string) => {
    setEditingItemModal({ categoryId: catId });
    setNewItemName('');
    setNewItemNameAr('');
    setNewItemCost(currency === 'EGP' ? 25.00 : 0.50);
    setNewItemQty(1);
    setNewItemUnit('pcs');
  };

  const handleSaveModalItem = () => {
    if (!editingItemModal) return;
    if (!newItemName.trim()) {
      toast.error('Please enter component name');
      return;
    }

    const costInUSD = currency === 'EGP' ? Number(newItemCost) / exchangeRate : Number(newItemCost);

    const newItem: PricingComponentItem = {
      id: 'custom_' + Date.now(),
      name: newItemName.trim(),
      nameAr: newItemNameAr.trim() || newItemName.trim(),
      unitCost: costInUSD,
      quantity: Number(newItemQty),
      unit: newItemUnit || 'pcs'
    };

    setCategories(prev => prev.map(cat => {
      if (cat.id !== editingItemModal.categoryId) return cat;
      return {
        ...cat,
        items: [...cat.items, newItem]
      };
    }));

    toast.success('New component added!');
    setEditingItemModal(null);
  };

  // Save Pricing Model to Firestore
  const handleSaveModelToFirestore = async () => {
    try {
      setIsSaving(true);
      const payload: Omit<ProductPricingModel, 'id'> = {
        productName,
        productCategory,
        gangCount: productCategory === 'smart_switch' ? (gangCount || 0) : 0,
        relayCount: productCategory === 'relay_board' ? (relayCount || 0) : 0,
        categories,
        laborCostPerUnit,
        scrapContingencyRate: scrapRate,
        overheadRate,
        targetRetailPrice: retailPriceUSD,
        targetWholesalePrice: wholesalePriceUSD,
        currency: 'USD',
        updatedAt: new Date().toISOString(),
        createdBy: profile?.name || 'Admin'
      };

      if (selectedModelId) {
        await updateDoc(doc(db, 'productPricings', selectedModelId), payload);
        toast.success('Pricing model updated successfully! 💾');
      } else {
        const ref = await addDoc(collection(db, 'productPricings'), {
          ...payload,
          createdAt: serverTimestamp()
        });
        setSelectedModelId(ref.id);
        toast.success('Pricing model saved to database! 🚀');
      }
    } catch (e: any) {
      toast.error(`Error saving model: ${e.message}`);
    } finally {
      setIsSaving(false);
    }
  };

  // Load Saved Pricing Model
  const handleLoadModel = (model: ProductPricingModel) => {
    setSelectedModelId(model.id || null);
    setProductName(model.productName);
    setProductCategory(model.productCategory);
    if (model.gangCount) setGangCount(model.gangCount);
    if (model.relayCount) setRelayCount(model.relayCount);
    if (model.categories) setCategories(model.categories);
    if (model.scrapContingencyRate !== undefined) setScrapRate(model.scrapContingencyRate);
    if (model.overheadRate !== undefined) setOverheadRate(model.overheadRate);
    if (model.laborCostPerUnit !== undefined) setLaborCostPerUnit(model.laborCostPerUnit);
    toast.success(`Loaded pricing model: ${model.productName}`);
  };

  const handleDeleteModel = async (id: string, name: string) => {
    if (!window.confirm(`Are you sure you want to delete "${name}"?`)) return;
    try {
      await deleteDoc(doc(db, 'productPricings', id));
      if (selectedModelId === id) setSelectedModelId(null);
      toast.success('Pricing model deleted');
    } catch (e: any) {
      toast.error(`Error deleting: ${e.message}`);
    }
  };

  // AI Cost Optimization Suggestions
  const handleRunAiOptimization = async () => {
    try {
      setIsAiOptimizing(true);
      const ai = getGeminiClient();
      
      const prompt = `You are a Senior Electronics Hardware Engineering Cost Estimator and Supply Chain Manager.
Analyze the following Product Bill of Materials (BOM) cost breakdown for product "${productName}" (${productCategory}):
Total Unit Cost (COGS): $${totalUnitCostUSD.toFixed(2)} USD.

Categories & Components Breakdown:
${categories.map(c => `- ${c.name}: $${c.items.reduce((s, i) => s + (i.unitCost * i.quantity), 0).toFixed(2)} USD\n  Items: ${c.items.map(i => `${i.name} ($${i.unitCost} x ${i.quantity})`).join(', ')}`).join('\n')}

Provide 3 to 4 actionable, highly realistic hardware design & manufacturing cost reduction strategies (Value Engineering / DFM).
Include recommendations on PCB panelization, SMT vs DIP optimization, Relay vs Triac alternatives, Enclosure tooling amortizing, packaging footprint optimization, and component sourcing.
Format your response with clear headings and bullet points in bulleted text.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt
      });

      setAiSuggestions(response.text || 'No suggestions returned');
      toast.success('AI Hardware Cost Optimization Report generated! 💡');
    } catch (e: any) {
      toast.error(`AI Optimization failed: ${e.message}`);
    } finally {
      setIsAiOptimizing(false);
    }
  };

  // Print Quotation
  const handlePrintQuotation = () => {
    window.print();
  };

  // Generate and Download CSV Pricing Sheet
  const handleExportCSV = () => {
    // Column headers
    const headers = [
      'Category (English)',
      'Category (Arabic)',
      'Item Name (English)',
      'Item Name (Arabic)',
      'Quantity',
      'Unit',
      `Unit Cost (${currency})`,
      `Total Cost (${currency})`,
      'Notes'
    ];

    const rows: string[][] = [];

    categories.forEach(cat => {
      cat.items.forEach(item => {
        const costConverted = Number((item.unitCost * mult).toFixed(2));
        const totalConverted = Number((item.unitCost * item.quantity * mult).toFixed(2));
        rows.push([
          cat.name,
          cat.id,
          item.name,
          item.notes || '',
          item.quantity.toString(),
          item.unit,
          costConverted.toString(),
          totalConverted.toString(),
          item.notes || ''
        ]);
      });
      // Category sum row
      const catTotalConverted = cat.items.reduce((sum, item) => sum + (item.unitCost * item.quantity * mult), 0);
      rows.push([
        `${cat.name} Total`,
        `${cat.name} Category Total`,
        '',
        '',
        '',
        '',
        '',
        Number(catTotalConverted.toFixed(2)).toString(),
        ''
      ]);
      // Blank spacer
      rows.push([]);
    });

    // Add Summary Blocks
    rows.push(['--- Financial Summary ---']);
    rows.push(['Raw BOM Total', '', '', '', '', '', '', Number((rawBOMTotalUSD * mult).toFixed(2)).toString()]);
    rows.push([`Scrap Contingency (${scrapRate}%)`, '', '', '', '', '', '', Number((scrapCostUSD * mult).toFixed(2)).toString()]);
    rows.push([`Overhead Cost (${overheadRate}%)`, '', '', '', '', '', '', Number((overheadCostUSD * mult).toFixed(2)).toString()]);
    rows.push(['Labor & QC Cost', '', '', '', '', '', '', Number((laborCostPerUnit * mult).toFixed(2)).toString()]);
    rows.push(['Total COGS (Production Cost per Unit)', '', '', '', '', '', '', Number((totalUnitCostUSD * mult).toFixed(2)).toString()]);
    rows.push([`Wholesale Price (${marginWholesale}% margin)`, '', '', '', '', '', '', Number((wholesalePriceUSD * mult).toFixed(2)).toString()]);
    rows.push([`Retail Price (${marginRetail}% margin)`, '', '', '', '', '', '', Number((retailPriceUSD * mult).toFixed(2)).toString()]);

    downloadCSVFile(
      `${productName.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_pricing_sheet.csv`,
      headers,
      rows
    );
    toast.success('CSV pricing report downloaded successfully! 📊');
  };

  return (
    <div className={embedded ? "space-y-8 pb-8 animate-fade-in" : "space-y-8 pb-16 animate-fade-in"}>
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-6 md:p-8 rounded-[2.5rem] border border-slate-100 shadow-xl shadow-slate-200/50">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-3 bg-primary/10 text-primary rounded-2xl">
              <Calculator className="w-8 h-8" />
            </div>
            <div>
              <h1 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight">
                Product Costing & Pricing Engine
              </h1>
              <p className="text-slate-500 font-medium text-xs md:text-sm mt-0.5">
                Product BOM breakdown, component cost calculation & margin optimization
              </p>
            </div>
          </div>
        </div>

        {/* Currency & Save Actions */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Currency Toggle */}
          <div className="flex items-center bg-slate-100 p-1 rounded-2xl border border-slate-200">
            <button
              onClick={() => setCurrency('USD')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all ${
                currency === 'USD' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              USD ($)
            </button>
            <button
              onClick={() => setCurrency('EGP')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all ${
                currency === 'EGP' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              EGP
            </button>
          </div>

          {currency === 'EGP' && (
            <div className="flex items-center gap-1.5 bg-amber-50 text-amber-900 px-3 py-1.5 rounded-2xl border border-amber-200/60 text-xs font-bold">
              <span>Rate: 1$ =</span>
              <input
                type="number"
                value={exchangeRate}
                onChange={(e) => setExchangeRate(Number(e.target.value) || 1)}
                className="w-16 px-1.5 py-0.5 bg-white border border-amber-300 rounded-lg text-center font-black focus:outline-none"
              />
              <span>EGP</span>
            </div>
          )}

          <button
            onClick={handlePrintQuotation}
            className="flex items-center gap-2 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl text-xs font-bold transition-all border border-slate-200 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span className="hidden sm:inline">Print / Export</span>
          </button>

          <button
            onClick={handleExportCSV}
            className="flex items-center gap-2 px-4 py-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-2xl text-xs font-bold transition-all cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>

          {canEdit && (
            <button
              onClick={handleSaveModelToFirestore}
              disabled={isSaving}
              className="flex items-center gap-2 px-5 py-2.5 bg-primary hover:bg-slate-800 text-white rounded-2xl text-xs font-black shadow-lg shadow-primary/20 transition-all cursor-pointer disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{isSaving ? 'Saving...' : 'Save Pricing Sheet'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Dynamic Production Cost Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4 bg-gradient-to-br from-slate-900 to-slate-950 p-6 rounded-[2rem] text-white border border-slate-800 shadow-2xl shadow-slate-950/20 relative overflow-hidden">
        {/* Subtle Decorative Glows */}
        <div className="absolute top-0 right-0 w-64 h-64 bg-primary/10 rounded-full blur-3xl pointer-events-none"></div>
        <div className="absolute bottom-0 left-0 w-48 h-48 bg-emerald-500/10 rounded-full blur-2xl pointer-events-none"></div>

        {/* Master COGS Card */}
        <div className="md:col-span-2 flex flex-col justify-between p-5 bg-white/5 border border-white/10 rounded-2xl relative z-10">
          <div>
            <div className="flex items-center gap-2 text-slate-400 text-xs font-black uppercase tracking-wider">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              <span>Total Unit Production Cost (COGS)</span>
            </div>
            <div className="text-4xl font-black mt-2 tracking-tight flex items-baseline gap-1 text-emerald-400">
              <span className="text-2xl font-bold">{currSymbol}</span>
              <span>{(totalUnitCostUSD * mult).toFixed(2)}</span>
              <span className="text-xs text-slate-400 font-bold ml-2">/ unit</span>
            </div>
          </div>
          <p className="text-slate-400 text-[11px] font-medium mt-4 leading-relaxed">
            Calculated dynamically: Includes Raw Hardware BOM, production scrap contingency ({scrapRate}%), manufacturing overheads ({overheadRate}%), and manual/SMT assembly labor.
          </p>
        </div>

        {/* Cost Breakdown Donut Chart */}
        <div className="md:col-span-1 flex flex-col justify-between p-4 bg-white/5 border border-white/10 rounded-2xl relative z-10 h-[180px] md:h-auto">
          <div className="flex items-center justify-between">
            <span className="text-slate-400 text-[10px] font-black uppercase tracking-wider">Cost Share</span>
            <span className="text-[9px] bg-emerald-500/20 text-emerald-400 px-1.5 py-0.5 rounded-full font-bold">Share %</span>
          </div>
          <div className="flex-1 min-h-[90px] relative flex items-center justify-center">
            {pieChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieChartData}
                    cx="50%"
                    cy="50%"
                    innerRadius={22}
                    outerRadius={36}
                    paddingAngle={2}
                    dataKey="value"
                  >
                    {pieChartData.map((entry, index) => (
                      <Cell key={`cell-summary-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <RechartsTooltip
                    contentStyle={{ backgroundColor: '#0f172a', borderColor: '#1e293b', borderRadius: '8px', color: '#fff', fontSize: '10px' }}
                    itemStyle={{ color: '#fff' }}
                    formatter={(val: any) => [`${currSymbol} ${val}`, '']}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <span className="text-slate-500 text-xs font-bold">No components</span>
            )}
          </div>
          <div className="flex flex-wrap gap-x-1.5 gap-y-1 justify-center mt-1">
            {pieChartData.slice(0, 3).map((item) => (
              <div key={item.name} className="flex items-center gap-1 text-[9px] text-slate-300 font-semibold">
                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                <span className="truncate max-w-[50px]">{item.name}</span>
              </div>
            ))}
            {pieChartData.length > 3 && (
              <span className="text-[9px] text-slate-500 font-bold">+{pieChartData.length - 3}</span>
            )}
          </div>
        </div>

        {/* Raw BOM Total */}
        <div className="flex flex-col justify-between p-5 bg-white/5 border border-white/10 rounded-2xl relative z-10">
          <div>
            <span className="text-slate-400 text-xs font-black uppercase tracking-wider">Raw Hardware BOM</span>
            <div className="text-2xl font-black mt-2 text-sky-400">
              {currSymbol} {(rawBOMTotalUSD * mult).toFixed(2)}
            </div>
          </div>
          <div className="text-xs text-slate-400 font-medium leading-relaxed mt-4">
            Core silicon microcontrollers, PCB substrates, physical enclosures, and packaging.
          </div>
        </div>

        {/* Contingency & Labor Split */}
        <div className="flex flex-col justify-between p-5 bg-white/5 border border-white/10 rounded-2xl relative z-10">
          <div>
            <span className="text-slate-400 text-xs font-black uppercase tracking-wider">Labor & Contingencies</span>
            <div className="text-2xl font-black mt-2 text-amber-400">
              {currSymbol} {((scrapCostUSD + overheadCostUSD + laborCostPerUnit) * mult).toFixed(2)}
            </div>
          </div>
          <div className="space-y-1 text-[11px] text-slate-400 font-semibold mt-4">
            <div className="flex justify-between border-b border-white/5 pb-1">
              <span>Scrap ({scrapRate}%):</span>
              <span className="text-white">{currSymbol} {(scrapCostUSD * mult).toFixed(2)}</span>
            </div>
            <div className="flex justify-between border-b border-white/5 pb-1">
              <span>Overhead ({overheadRate}%):</span>
              <span className="text-white">{currSymbol} {(overheadCostUSD * mult).toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span>Factory Labor:</span>
              <span className="text-white">{currSymbol} {(laborCostPerUnit * mult).toFixed(2)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Preset Product Selector & Dynamic Parametric Configurator */}
      <div className="bg-white p-6 rounded-[2rem] border border-slate-100 shadow-lg space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Settings2 className="w-5 h-5 text-primary" />
              <span>Product Type & Parametric Configuration</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Select product architecture or configure switch gangs and relay channel parameters dynamically.
            </p>
          </div>

          {/* Product Category Tabs */}
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => handleCategorySwitch('smart_switch')}
              className={`flex items-center gap-2 px-4 py-2 rounded-2xl text-xs font-bold transition-all border cursor-pointer ${
                productCategory === 'smart_switch'
                  ? 'bg-primary text-white border-primary shadow-md shadow-primary/20'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Zap className="w-4 h-4" />
              <span>Smart Touch Switch</span>
            </button>

            <button
              onClick={() => handleCategorySwitch('relay_board')}
              className={`flex items-center gap-2 px-4 py-2 rounded-2xl text-xs font-bold transition-all border cursor-pointer ${
                productCategory === 'relay_board'
                  ? 'bg-primary text-white border-primary shadow-md shadow-primary/20'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Cpu className="w-4 h-4" />
              <span>Relay Board Module</span>
            </button>

            <button
              onClick={() => handleCategorySwitch('sensor_node')}
              className={`flex items-center gap-2 px-4 py-2 rounded-2xl text-xs font-bold transition-all border cursor-pointer ${
                productCategory === 'sensor_node'
                  ? 'bg-primary text-white border-primary shadow-md shadow-primary/20'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Wind className="w-4 h-4" />
              <span>Air Quality Sensor</span>
            </button>

            <button
              onClick={() => handleCategorySwitch('smart_plug')}
              className={`flex items-center gap-2 px-4 py-2 rounded-2xl text-xs font-bold transition-all border cursor-pointer ${
                productCategory === 'smart_plug'
                  ? 'bg-primary text-white border-primary shadow-md shadow-primary/20'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Eye className="w-4 h-4" />
              <span>Human Presence Sensor</span>
            </button>

            <button
              onClick={() => handleCategorySwitch('custom')}
              className={`flex items-center gap-2 px-4 py-2 rounded-2xl text-xs font-bold transition-all border cursor-pointer ${
                productCategory === 'custom'
                  ? 'bg-primary text-white border-primary shadow-md shadow-primary/20'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Sliders className="w-4 h-4" />
              <span>Custom Hardware</span>
            </button>
          </div>
        </div>

        {/* Parametric Inputs depending on selected type */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-end bg-slate-50/60 p-5 rounded-2xl border border-slate-200/60">
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
              Product Name / Title
            </label>
            <input
              type="text"
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>

          {/* Smart Switch Parametric Gang Selector */}
          {productCategory === 'smart_switch' && (
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                Gangs Count: <span className="text-primary font-black">{gangCount} Gang</span>
              </label>
              <div className="grid grid-cols-4 gap-2">
                {[1, 2, 3, 4].map((gang) => (
                  <button
                    key={gang}
                    type="button"
                    onClick={() => handleGangChange(gang)}
                    className={`py-2 rounded-xl text-xs font-black transition-all cursor-pointer border ${
                      gangCount === gang
                        ? 'bg-primary text-white border-primary shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {gang} Gang
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Relay Board Parametric Channel Selector */}
          {productCategory === 'relay_board' && (
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                Relay Channels: <span className="text-primary font-black">{relayCount} Channels</span>
              </label>
              <div className="grid grid-cols-4 gap-2">
                {[2, 4, 8, 16].map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => handleRelayCountChange(ch)}
                    className={`py-2 rounded-xl text-xs font-black transition-all cursor-pointer border ${
                      relayCount === ch
                        ? 'bg-primary text-white border-primary shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {ch} Ch
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Saved Models Dropdown */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
              Load Saved Model ({savedModels.length})
            </label>
            <select
              onChange={(e) => {
                const found = savedModels.find(m => m.id === e.target.value);
                if (found) handleLoadModel(found);
              }}
              value={selectedModelId || ''}
              className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary/20"
            >
              <option value="">-- Select Saved Firestore Sheet --</option>
              {savedModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.productName} ({new Date(m.updatedAt).toLocaleDateString()})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Top Financial Dashboard Key Metrics Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Unit Manufacturing Cost (COGS) */}
        <div className="bg-gradient-to-br from-slate-900 to-slate-800 text-white p-6 rounded-[2rem] shadow-xl relative overflow-hidden">
          <div className="absolute top-0 right-0 p-6 opacity-10">
            <Calculator className="w-24 h-24 text-white" />
          </div>
          <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
            Total COGS (Unit Production Cost)
          </div>
          <div className="text-3xl font-black tracking-tight text-white">
            {currSymbol} {(totalUnitCostUSD * mult).toFixed(2)}
          </div>
          <div className="text-[11px] font-semibold text-emerald-400 mt-2 flex items-center gap-1">
            <Check className="w-3.5 h-3.5" />
            <span>Includes Raw BOM + Scrap ({scrapRate}%) + Labor</span>
          </div>
        </div>

        {/* Wholesale Price */}
        <div className="bg-white p-6 rounded-[2rem] border border-slate-100 shadow-lg relative overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
              Wholesale Price
            </span>
            <span className="text-xs font-black text-blue-600 bg-blue-50 px-2 py-0.5 rounded-lg border border-blue-100">
              {marginWholesale}% Margin
            </span>
          </div>
          <div className="text-3xl font-black text-slate-900">
            {currSymbol} {(wholesalePriceUSD * mult).toFixed(2)}
          </div>
          <p className="text-[11px] text-slate-500 font-medium mt-2">
            Profit per Unit: <span className="font-bold text-emerald-600">+{currSymbol} {((wholesalePriceUSD - totalUnitCostUSD) * mult).toFixed(2)}</span>
          </p>
        </div>

        {/* Target Retail MSRP */}
        <div className="bg-white p-6 rounded-[2rem] border border-slate-100 shadow-lg relative overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
              Retail Price (MSRP)
            </span>
            <span className="text-xs font-black text-purple-600 bg-purple-50 px-2 py-0.5 rounded-lg border border-purple-100">
              {marginRetail}% Margin
            </span>
          </div>
          <div className="text-3xl font-black text-slate-900">
            {currSymbol} {(retailPriceUSD * mult).toFixed(2)}
          </div>
          <p className="text-[11px] text-slate-500 font-medium mt-2">
            Profit per Unit: <span className="font-bold text-emerald-600">+{currSymbol} {((retailPriceUSD - totalUnitCostUSD) * mult).toFixed(2)}</span>
          </p>
        </div>

        {/* Batch Total Investment */}
        <div className="bg-white p-6 rounded-[2rem] border border-slate-100 shadow-lg relative overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
              Batch Cost ({batchSize} Units)
            </span>
            <span className="text-xs font-black text-amber-600 bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-100">
              Volume Discount
            </span>
          </div>
          <div className="text-3xl font-black text-slate-900">
            {currSymbol} {(totalBatchCostUSD * mult).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <p className="text-[11px] text-slate-500 font-medium mt-2">
            Wholesale Revenue: <span className="font-bold text-slate-800">{currSymbol} {(totalBatchWholesaleRevenueUSD * mult).toLocaleString('en-US', { maximumFractionDigits: 0 })}</span>
          </p>
        </div>
      </div>

      {/* Main Breakdown Section & Cost Distribution Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left 2 Columns: Detailed BOM Cost Breakdown Categories */}
        <div className="lg:col-span-2 space-y-6">
          <div className="flex items-center justify-between bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
            <div>
              <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
                <Layers className="w-5 h-5 text-primary" />
                <span>Component Cost Breakdown by Category</span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Click category headers to expand or edit component unit costs and quantities.
              </p>
            </div>

            <button
              onClick={() => {
                const allOpen = Object.values(expandedCategories).every(v => v);
                const nextState: Record<string, boolean> = {};
                categories.forEach(c => nextState[c.id] = !allOpen);
                setExpandedCategories(nextState);
              }}
              className="text-xs font-bold text-primary hover:underline cursor-pointer"
            >
              Toggle All
            </button>
          </div>

          {/* Categories Accordions */}
          {categories.map((cat) => {
            const isExpanded = expandedCategories[cat.id] ?? true;
            const categoryTotalUSD = cat.items.reduce((sum, item) => sum + (item.unitCost * item.quantity), 0);
            const percentageOfTotal = rawBOMTotalUSD > 0 ? ((categoryTotalUSD / rawBOMTotalUSD) * 100).toFixed(1) : '0';

            return (
              <div key={cat.id} className="bg-white rounded-3xl border border-slate-100 shadow-lg overflow-hidden">
                {/* Category Header */}
                <div 
                  onClick={() => setExpandedCategories(prev => ({ ...prev, [cat.id]: !isExpanded }))}
                  className="flex items-center justify-between p-5 bg-slate-50/80 hover:bg-slate-100/80 transition-colors cursor-pointer select-none"
                >
                  <div className="flex items-center gap-3">
                    <div 
                      className="w-3 h-8 rounded-full" 
                      style={{ backgroundColor: CATEGORY_COLORS[cat.id] || '#64748b' }} 
                    />
                    <div>
                      <h3 className="text-base font-extrabold text-slate-900">{cat.name}</h3>
                      <span className="text-xs font-semibold text-slate-400">{cat.items.length} components</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <span className="text-base font-black text-slate-900">
                        {currSymbol} {(categoryTotalUSD * mult).toFixed(2)}
                      </span>
                      <span className="text-xs font-bold text-slate-400 block">
                        {percentageOfTotal}% of raw BOM
                      </span>
                    </div>
                    {isExpanded ? <ChevronUp className="w-5 h-5 text-slate-400" /> : <ChevronDown className="w-5 h-5 text-slate-400" />}
                  </div>
                </div>

                {/* Category Items Table */}
                <AnimatePresence>
                  {isExpanded && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      className="p-5 border-t border-slate-100 space-y-3"
                    >
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-100 text-slate-400 font-bold uppercase tracking-wider">
                              <th className="pb-3 font-extrabold">Component Name</th>
                              <th className="pb-3 text-center font-extrabold">Unit Cost ({currSymbol})</th>
                              <th className="pb-3 text-center font-extrabold">Qty</th>
                              <th className="pb-3 text-right font-extrabold">Subtotal</th>
                              {canEdit && <th className="pb-3 text-center font-extrabold">Action</th>}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-50">
                            {cat.items.map((item) => {
                              const itemSubtotalUSD = item.unitCost * item.quantity;
                              return (
                                <tr key={item.id} className="hover:bg-slate-50/60 transition-colors">
                                  <td className="py-3 pr-2">
                                    <div className="font-bold text-slate-900">{item.name}</div>
                                    {item.notes && <div className="text-[11px] text-slate-400 font-medium">{item.notes}</div>}
                                  </td>
                                  <td className="py-3 px-2 text-center">
                                    {canEdit ? (
                                      <input
                                        type="number"
                                        step="0.01"
                                        value={Number((item.unitCost * mult).toFixed(2))}
                                        onChange={(e) => {
                                          const val = Number(e.target.value);
                                          const usdValue = currency === 'EGP' ? val / exchangeRate : val;
                                          handleUpdateItemValue(cat.id, item.id, 'unitCost', usdValue);
                                        }}
                                        className="w-20 px-2 py-1 text-center bg-slate-50 border border-slate-200 rounded-lg font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                                      />
                                    ) : (
                                      <span className="font-bold text-slate-800">{currSymbol} {(item.unitCost * mult).toFixed(2)}</span>
                                    )}
                                  </td>
                                  <td className="py-3 px-2 text-center">
                                    {canEdit ? (
                                      <input
                                        type="number"
                                        step="1"
                                        value={item.quantity}
                                        onChange={(e) => handleUpdateItemValue(cat.id, item.id, 'quantity', Number(e.target.value))}
                                        className="w-16 px-2 py-1 text-center bg-slate-50 border border-slate-200 rounded-lg font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                                      />
                                    ) : (
                                      <span className="font-bold text-slate-800">{item.quantity} {item.unit}</span>
                                    )}
                                  </td>
                                  <td className="py-3 pl-2 text-right font-black text-slate-900">
                                    {currSymbol} {(itemSubtotalUSD * mult).toFixed(2)}
                                  </td>
                                  {canEdit && (
                                    <td className="py-3 text-center">
                                      <button
                                        onClick={() => handleDeleteItem(cat.id, item.id)}
                                        className="p-1 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-lg transition-colors cursor-pointer"
                                        title="Delete Item"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {canEdit && (
                        <div className="pt-2">
                          <button
                            onClick={() => handleOpenAddItemModal(cat.id)}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-primary hover:bg-primary/5 rounded-xl transition-all cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add Component to {cat.name}</span>
                          </button>
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}

          {/* Labor, Scrap & Overhead Parameters Controls */}
          <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-lg space-y-4">
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Settings2 className="w-5 h-5 text-primary" />
              <span>Overhead, Scrap Contingency & Margin Adjuster</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 pt-2">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Scrap / Defect Rate (%): <span className="text-primary font-black">{scrapRate}%</span>
                </label>
                <input
                  type="range"
                  min="0"
                  max="10"
                  step="0.5"
                  value={scrapRate}
                  onChange={(e) => setScrapRate(Number(e.target.value))}
                  className="w-full accent-primary cursor-pointer"
                />
                <span className="text-[11px] text-slate-400 block mt-1">Cost: +{currSymbol} {(scrapCostUSD * mult).toFixed(2)}</span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Overhead & Shipping (%): <span className="text-primary font-black">{overheadRate}%</span>
                </label>
                <input
                  type="range"
                  min="0"
                  max="15"
                  step="0.5"
                  value={overheadRate}
                  onChange={(e) => setOverheadRate(Number(e.target.value))}
                  className="w-full accent-primary cursor-pointer"
                />
                <span className="text-[11px] text-slate-400 block mt-1">Cost: +{currSymbol} {(overheadCostUSD * mult).toFixed(2)}</span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Wholesale Margin (%): <span className="text-blue-600 font-black">{marginWholesale}%</span>
                </label>
                <input
                  type="range"
                  min="10"
                  max="60"
                  step="1"
                  value={marginWholesale}
                  onChange={(e) => setMarginWholesale(Number(e.target.value))}
                  className="w-full accent-blue-600 cursor-pointer"
                />
                <span className="text-[11px] text-slate-400 block mt-1">Price: {currSymbol} {(wholesalePriceUSD * mult).toFixed(2)}</span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Retail MSRP Margin (%): <span className="text-purple-600 font-black">{marginRetail}%</span>
                </label>
                <input
                  type="range"
                  min="20"
                  max="85"
                  step="1"
                  value={marginRetail}
                  onChange={(e) => setMarginRetail(Number(e.target.value))}
                  className="w-full accent-purple-600 cursor-pointer"
                />
                <span className="text-[11px] text-slate-400 block mt-1">Price: {currSymbol} {(retailPriceUSD * mult).toFixed(2)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right 1 Column: Charts, AI Optimization & Batch Simulator */}
        <div className="space-y-6">
          {/* Cost Distribution Pie Chart */}
          <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-lg">
            <h3 className="text-base font-extrabold text-slate-900 mb-4 flex items-center justify-between">
              <span className="flex items-center gap-2">
                <PieChartIcon className="w-5 h-5 text-primary" />
                <span>Cost Percentage Share</span>
              </span>
              <span className="text-xs font-black text-slate-500">
                Total: {currSymbol} {(rawBOMTotalUSD * mult).toFixed(2)}
              </span>
            </h3>

            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieChartData}
                    cx="50%"
                    cy="50%"
                    innerRadius={55}
                    outerRadius={85}
                    paddingAngle={3}
                    dataKey="value"
                  >
                    {pieChartData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <RechartsTooltip formatter={(val: any) => [`${currSymbol} ${val}`, 'Cost']} />
                </PieChart>
              </ResponsiveContainer>
            </div>

            {/* Custom Legend */}
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
              {pieChartData.map((item) => (
                <div key={item.name} className="flex items-center gap-2 text-xs">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                  <span className="text-slate-600 font-semibold truncate">{item.name}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Batch Scale Volume Simulator */}
          <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-lg space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-emerald-600" />
                <span>Batch Economies of Scale</span>
              </h3>
              <span className="text-xs font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-md">
                Volume Discounts
              </span>
            </div>

            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barChartData}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                  <RechartsTooltip />
                  <Bar dataKey="UnitCost" name="Unit Cost" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Wholesale" name="Wholesale" fill="#10b981" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Batch Quantity Selector Slider */}
            <div className="pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between text-xs font-bold text-slate-700 mb-1">
                <span>Production Batch Size:</span>
                <span className="text-primary font-black text-sm">{batchSize} Units</span>
              </div>
              <input
                type="range"
                min="50"
                max="5000"
                step="50"
                value={batchSize}
                onChange={(e) => setBatchSize(Number(e.target.value))}
                className="w-full accent-primary cursor-pointer"
              />
              <div className="flex justify-between text-[10px] font-bold text-slate-400 mt-1">
                <span>50</span>
                <span>500</span>
                <span>1,000</span>
                <span>5,000</span>
              </div>
            </div>
          </div>

          {/* AI Hardware Cost Optimizer Card */}
          <div className="bg-gradient-to-br from-indigo-900 via-primary to-slate-900 text-white p-6 rounded-3xl shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-white/10 rounded-xl">
                  <Sparkles className="w-5 h-5 text-amber-300 animate-pulse" />
                </div>
                <h3 className="text-base font-black tracking-tight text-white">AI Cost Optimization</h3>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed font-medium">
              Analyze component footprints, PCB layer counts, and supplier alternatives to lower COGS without sacrificing reliability.
            </p>

            <button
              onClick={handleRunAiOptimization}
              disabled={isAiOptimizing}
              className="w-full py-3 bg-white hover:bg-slate-100 text-slate-900 font-extrabold text-xs rounded-2xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4 text-primary" />
              <span>{isAiOptimizing ? 'Analyzing Hardware BOM...' : 'Generate AI Cost Reduction Report'}</span>
            </button>

            {aiSuggestions && (
              <div className="mt-4 p-4 bg-white/10 rounded-2xl text-xs text-slate-200 leading-relaxed max-h-60 overflow-y-auto font-sans whitespace-pre-wrap">
                {aiSuggestions}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Add New Item Modal */}
      <AnimatePresence>
        {editingItemModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4 border border-slate-100"
            >
              <h3 className="text-lg font-black text-slate-900">Add New Component Item</h3>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Component Name (English)</label>
                  <input
                    type="text"
                    placeholder="e.g. 10uF 50V Ceramic Capacitor"
                    value={newItemName}
                    onChange={(e) => setNewItemName(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:outline-none focus:bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Component Alias / Secondary Name (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. 10uF Ceramic Capacitor SMD"
                    value={newItemNameAr}
                    onChange={(e) => setNewItemNameAr(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:outline-none focus:bg-white"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Unit Cost ({currSymbol})</label>
                    <input
                      type="number"
                      step="0.01"
                      value={newItemCost}
                      onChange={(e) => setNewItemCost(Number(e.target.value))}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold focus:outline-none focus:bg-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Quantity</label>
                    <input
                      type="number"
                      value={newItemQty}
                      onChange={(e) => setNewItemQty(Number(e.target.value))}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold focus:outline-none focus:bg-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Unit</label>
                    <input
                      type="text"
                      placeholder="pcs"
                      value={newItemUnit}
                      onChange={(e) => setNewItemUnit(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold focus:outline-none focus:bg-white"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingItemModal(null)}
                  className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-800 rounded-xl transition-all"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveModalItem}
                  className="px-5 py-2 bg-primary hover:bg-slate-800 text-white text-xs font-black rounded-xl transition-all shadow-md"
                >
                  Add Item
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
