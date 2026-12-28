import React, { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { collection, query, onSnapshot, addDoc, deleteDoc, doc, updateDoc, orderBy, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { Plus, Trash2, Edit2, Package, Layers, X, CheckSquare, Clock, AlertCircle, Database, Image as ImageIcon, Upload, Sparkles, ClipboardList, Calculator, ShieldCheck } from 'lucide-react';
import { uploadToDrive } from '../lib/drive';
import { useAuth } from '../contexts/AuthContext';
import { useAppData } from '../contexts/AppDataContext';
import StatusBadge from '../components/ui/StatusBadge';
import ModalShell from '../components/ui/ModalShell';
import { motion, AnimatePresence } from 'motion/react';
import { getGeminiClient, Type } from '../lib/gemini';
import { restoreCompleteDatabase } from '../lib/databaseRecovery';
import toast from 'react-hot-toast';

const ProductStageReport = React.lazy(() => import('./ProductStageReport'));
const ProductPricing = React.lazy(() => import('./ProductPricing'));
const DvtPilotQcTab = React.lazy(() => import('../components/products/DvtPilotQcTab'));

type ProductsHubTab = 'catalog' | 'stages' | 'qc' | 'pricing';

export default function Products() {
  const { products, phases, users } = useAppData();
  const [newProduct, setNewProduct] = useState({ name: '', description: '', status: 'Active', imageUrl: '', ownerId: '' });
  const [newPhase, setNewPhase] = useState({ productId: '', name: '', order: 0, status: 'Pending', ownerId: '', dependencyPhaseId: '' });
  const [generatedData, setGeneratedData] = useState<{ phases: any[] } | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const { profile, isAdmin, isHardware } = useAuth();
  const canEdit = isAdmin || isHardware;

  const [searchParams, setSearchParams] = useSearchParams();
  const defaultTab: ProductsHubTab = canEdit ? 'catalog' : 'stages';
  const resolveTab = (rawTab: string | null): ProductsHubTab => {
    if (rawTab === 'pricing' && isAdmin) return 'pricing';
    if (rawTab === 'qc') return 'qc';
    if (rawTab === 'stages') return 'stages';
    if (rawTab === 'catalog' && canEdit) return 'catalog';
    return defaultTab;
  };
  const [activeTab, setActiveTab] = useState<ProductsHubTab>(() => resolveTab(searchParams.get('tab')));

  useEffect(() => {
    setActiveTab(resolveTab(searchParams.get('tab')));
  }, [searchParams, canEdit, isAdmin]);

  const handleTabChange = (tab: ProductsHubTab) => {
    const safeTab = resolveTab(tab);
    setActiveTab(safeTab);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (safeTab === defaultTab) {
        next.delete('tab');
      } else {
        next.set('tab', safeTab);
      }
      return next;
    }, { replace: true });
  };

  const [editingProduct, setEditingProduct] = useState<any | null>(null);
  const [editingPhase, setEditingPhase] = useState<any | null>(null);
  const [productToDelete, setProductToDelete] = useState<string | null>(null);
  const [phaseToDelete, setPhaseToDelete] = useState<string | null>(null);
  const [isSeeding, setIsSeeding] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [showSeedConfirm, setShowSeedConfirm] = useState(false);
  const [seedSuccess, setSeedSuccess] = useState(false);
  const [seedSuccessMessage, setSeedSuccessMessage] = useState('Project seeded successfully!');
  const [seedTarget, setSeedTarget] = useState<'both' | 'air_quality' | 'human_presence' | 'spx'>('both');
  
  const [boms, setBoms] = useState<any[]>([]);
  const [inventory, setInventory] = useState<any[]>([]);

  useEffect(() => {
    if (activeTab !== 'catalog') return;

    const unsubscribeBoms = onSnapshot(
      collection(db, 'boms'),
      (snapshot) => {
        setBoms(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      },
      (err) => console.warn('BOMs listener paused:', (err as any)?.code || err.message)
    );

    const unsubscribeInv = onSnapshot(
      collection(db, 'inventory'),
      (snapshot) => {
        setInventory(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      },
      (err) => console.warn('Inventory listener paused:', (err as any)?.code || err.message)
    );

    return () => {
      unsubscribeBoms();
      unsubscribeInv();
    };
  }, [activeTab]);

  const calculateBomCost = (productId: string) => {
      const bom = boms.find(b => b.productId === productId);
      if (!bom) return 0;
      let cost = 0;
      bom.components?.forEach((c: any) => {
          const item = inventory.find(i => i.id === c.itemId);
          if (item) cost += ((item.unitCost || 0) * (c.quantity || 0));
      });
      return cost;
  };

  const handleImageUpload = async (file: File, isEditing: boolean = false) => {
    setIsUploading(true);
    setUploadProgress(0);
    try {
      const result = await uploadToDrive(file, (progress) => {
        setUploadProgress(Math.round(progress));
      });
      
      if (result && result.id) {
        // Route Google Drive images through the authenticated server proxy so private Drive images render for all users
        const imageUrl =
          result.source === 'workspace-local'
            ? (result.url || result.webViewLink || '')
            : `/api/drive/files/${result.id}/content`;
        if (isEditing && editingProduct) {
          setEditingProduct({ ...editingProduct, imageUrl });
        } else {
          setNewProduct({ ...newProduct, imageUrl });
        }
      }
    } catch (error) {
      console.error('Upload failed:', error);
      toast.error('Failed to upload image. Please try again.');
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
    }
  };

  const generateProductStructureWithAI = async () => {
    if (!newProduct.name || !newProduct.description) {
      toast.error('Please provide a product name and description first.');
      return;
    }
    setIsGenerating(true);
    try {
      const response = await getGeminiClient().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Generate a project structure for a product named "${newProduct.name}" with the description: "${newProduct.description}".`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            // @ts-ignore
            type: Type.OBJECT,
            properties: {
              phases: {
                // @ts-ignore
                type: Type.ARRAY,
                items: {
                  // @ts-ignore
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    order: { type: Type.NUMBER },
                    tasks: {
                      // @ts-ignore
                      type: Type.ARRAY,
                      items: {
                        // @ts-ignore
                        type: Type.OBJECT,
                        properties: {
                          title: { type: Type.STRING },
                          expectedOutput: { type: Type.STRING }
                        },
                        required: ['title', 'expectedOutput']
                      }
                    }
                  },
                  required: ['name', 'order', 'tasks']
                }
              }
            },
            required: ['phases']
          }
        }
      });
      
      const responseText = response.text || '';
      const data = JSON.parse(responseText);
      console.log('AI Response:', data);
      
      if (!data || !data.phases) {
        throw new Error('Invalid JSON returned by AI');
      }
      
      setGeneratedData(data);
      toast.success('AI generation complete! Click "Create Product" to save it.');
    } catch (error) {
      console.error('AI generation failed:', error);
      toast.error(`Failed to generate project structure: ${error instanceof Error ? error.message : 'Unknown error'}. Please try again.`);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const batch = writeBatch(db);
      const productRef = doc(collection(db, 'products'));
      batch.set(productRef, {
        name: newProduct.name,
        description: newProduct.description,
        status: newProduct.status,
        imageUrl: newProduct.imageUrl || '',
        ownerId: newProduct.ownerId
      });

      if (generatedData) {
        generatedData.phases.forEach((phase: any) => {
          const phaseRef = doc(collection(db, 'phases'));
          batch.set(phaseRef, {
            productId: productRef.id,
            name: phase.name,
            order: phase.order,
            status: 'Pending',
            ownerId: '',
            dependencyPhaseId: ''
          });
          phase.tasks.forEach((task: any) => {
            const taskRef = doc(collection(db, 'tasks'));
            batch.set(taskRef, {
              phaseId: phaseRef.id,
              title: task.title,
              expectedOutput: task.expectedOutput,
              status: 'Pending',
              assignedTo: ''
            });
          });
        });
      }

      await batch.commit();
      setNewProduct({ name: '', description: '', status: 'Active', imageUrl: '', ownerId: '' });
      setGeneratedData(null);
      toast.success('Product and structure added successfully!');
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'products');
    }
  };

  const handleUpdateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    try {
      const productRef = doc(db, 'products', editingProduct.id);
      await updateDoc(productRef, {
        name: editingProduct.name,
        description: editingProduct.description,
        status: editingProduct.status,
        imageUrl: editingProduct.imageUrl || ''
      });
      setEditingProduct(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `products/${editingProduct.id}`);
    }
  };

  const confirmDeleteProduct = async () => {
    if (!productToDelete) return;
    try {
      await deleteDoc(doc(db, 'products', productToDelete));
      setProductToDelete(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `products/${productToDelete}`);
    }
  };

  const handleAddPhase = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await addDoc(collection(db, 'phases'), {
        ...newPhase,
        order: Number(newPhase.order)
      });
      setNewPhase({ productId: '', name: '', order: 0, status: 'Pending', ownerId: '', dependencyPhaseId: '' });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'phases');
    }
  };

  const handleUpdatePhase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPhase) return;
    try {
      const phaseRef = doc(db, 'phases', editingPhase.id);
      await updateDoc(phaseRef, {
        productId: editingPhase.productId,
        name: editingPhase.name,
        order: Number(editingPhase.order),
        status: editingPhase.status || 'Pending'
      });
      setEditingPhase(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `phases/${editingPhase.id}`);
    }
  };

  const confirmDeletePhase = async () => {
    if (!phaseToDelete) return;
    try {
      await deleteDoc(doc(db, 'phases', phaseToDelete));
      setPhaseToDelete(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `phases/${phaseToDelete}`);
    }
  };

  const handleSeedSPXCentralizedBoard = async () => {
    setIsSeeding(true);
    try {
      const batch = writeBatch(db);

      const productRef = doc(collection(db, 'products'));
      batch.set(productRef, { 
        name: "SPX Centralized Board", 
        description: "Commercial MVP v1.0.0. Edge-AI, 100% Offline Execution, Centralized Hub for B2B/Hotels. Features: ESP32-S3, Ethernet, RS485, 12x 16A Relays, 12x Digital Inputs, RTC, Watchdog.", 
        status: "Active" 
      });

      const phasesData = [
        { name: "Hardware Design & Requirements gathering", order: 1 },
        { name: "Power & Protection Circuitry", order: 2 },
        { name: "Communication & Connectivity", order: 3 },
        { name: "I/O Stage Implementation", order: 4 },
        { name: "Safety & Maintenance Features", order: 5 },
        { name: "Firmware & Integration", order: 6 }
      ];

      const phaseRefs = phasesData.map(p => {
        const ref = doc(collection(db, 'phases'));
        batch.set(ref, { productId: productRef.id, name: p.name, order: p.order, status: 'Pending' });
        return ref;
      });

      // Added detailed tasks and expected outputs
      const tasksData = [
        // Phase 1: Hardware Design & Requirements gathering
        { phaseIndex: 0, title: "MCU Verification and Layout Planning", expectedOutput: "Deliver block diagram indicating positioning of the ESP32-S3 module, memory (8MB PSRAM and 16MB Flash), and routing guidelines for high-speed signals avoiding interference." },
        { phaseIndex: 0, title: "Component Sourcing and BOM Creation", expectedOutput: "A complete Bill of Materials (BOM) spreadsheet containing verified part numbers, supplier links, availability checks, and cost estimates for 1st prototype batch." },
        
        // Phase 2: Power & Protection Circuitry
        { phaseIndex: 1, title: "Primary Power Architecture Design", expectedOutput: "Schematics delivered containing a Buck converter stepping down 24V/12V DC input to a stable 5V, factoring in maximum load conditions." },
        { phaseIndex: 1, title: "Secondary Regulation and Protection", expectedOutput: "Schematics detailing 3.3V LDO for MCU, PTC resettable fuses on inputs, reverse polarity protection diodes, and TVS diodes for transient voltage suppression." },
        
        // Phase 3: Communication & Connectivity
        { phaseIndex: 2, title: "Ethernet PHY Integration", expectedOutput: "Validated RMII routing for LAN8720 Ethernet PHY including 50MHz clock lines design to reduce EMI, and isolated RJ45 MagJack selection." },
        { phaseIndex: 2, title: "RS485 Transceiver Design", expectedOutput: "Half-duplex RS485 implementation (e.g., MAX485/SP3485) featuring fail-safe biasing, termination resistors, and optical/galvanic isolation for industrial environments." },
        
        // Phase 4: I/O Stage Implementation
        { phaseIndex: 3, title: "Relay Output Subsystem", expectedOutput: "PCB layout for 12 independent 16A relays with proper UL tracking creepage/clearance distances, flyback diodes, and transistor/optocoupler driving circuits." },
        { phaseIndex: 3, title: "Digital Input Subsystem", expectedOutput: "Schematic for 12 opto-isolated digital inputs accepting ranging voltages (e.g., 5-24V) with RC low-pass filters for hardware debouncing." },

        // Phase 5: Safety & Maintenance Features
        { phaseIndex: 4, title: "RTC Implementation", expectedOutput: "I2C based DS3231 RTC integration with coin cell battery backup circuit guaranteeing offline timekeeping for offline logic." },
        { phaseIndex: 4, title: "Hardware Watchdog", expectedOutput: "Implementation of an external hardware watchdog timer (WDT) that will reset the ESP32-S3 if the firmware hangs, ensuring 100% uptime." },
        
        // Phase 6: Firmware & Integration
        { phaseIndex: 5, title: "FreeRTOS Task Architecture", expectedOutput: "A mapped out software architecture document detailing FreeRTOS tasks, priorities, and inter-task communication (Queues/Semaphores) separating network from hardware processing." },
        { phaseIndex: 5, title: "MQTT and Local REST API", expectedOutput: "Source code implementing an asynchronous MQTT client with reconnections and a local REST API server supporting GET/POST for local B2B controlling without internet." },
        { phaseIndex: 5, title: "Edge-AI and Offline Logic Configuration", expectedOutput: "Implementation of the rules engine stored in NVS, where offline logic (if IN1 triggers -> Toggle Relay 12) is executed within 50ms completely offline." }
      ];

      tasksData.forEach(t => {
        const ref = doc(collection(db, 'tasks'));
        batch.set(ref, {
          phaseId: phaseRefs[t.phaseIndex].id,
          title: t.title,
          expectedOutput: t.expectedOutput,
          status: 'Pending',
          assignedTo: ''
        });
      });

      await batch.commit();
      setSeedSuccess(true);
      setTimeout(() => setSeedSuccess(false), 5000);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'products/seed-centralized');
    } finally {
      setIsSeeding(false);
    }
  };

  const handleSeedSPXData = async () => {
    setIsSeeding(true);
    try {
      const batch = writeBatch(db);

      const productRef = doc(collection(db, 'products'));
      batch.set(productRef, { 
        name: "SPX Smart Switch", 
        description: "4-Channel Smart Touch Switch with Edge AI / Offline Logic", 
        status: "Active" 
      });

      const phasesData = [
        { name: "Hardware & PCB Design", order: 1 },
        { name: "Embedded Firmware", order: 2 },
        { name: "Cloud & Backend Integration", order: 3 },
        { name: "Frontend & Mobile App", order: 4 },
        { name: "Testing & Quality Assurance (QA)", order: 5 },
        { name: "Pilot Production & Assembly", order: 6 }
      ];

      const phaseRefs = phasesData.map(p => {
        const ref = doc(collection(db, 'phases'));
        batch.set(ref, { productId: productRef.id, name: p.name, order: p.order, status: 'Pending' });
        return ref;
      });

      const tasksData = [
        { phaseIndex: 0, title: "Schematic Design", expectedOutput: "Schematic Design for ESP32-WROOM-32E, including AC-DC step-down power supply and 3.3V LDO regulator." },
        { phaseIndex: 0, title: "220V/5V Isolation", expectedOutput: "Design 220V/5V galvanic isolation circuits for 4x 10A relays using optocouplers and flyback diodes." },
        { phaseIndex: 0, title: "Touch Sensor Integration", expectedOutput: "Integrate capacitive touch sensor IC (e.g., CAP1188) with noise filtering for 3mm tempered glass panel." },
        { phaseIndex: 0, title: "PCB Routing", expectedOutput: "PCB Routing in Altium Designer enforcing strict creepage and clearance rules (>3mm) for 220V AC tracks." },
        { phaseIndex: 0, title: "BOM & Manufacturing Files", expectedOutput: "Generate Gerber, NC Drill, Pick & Place files; finalize the Bill of Materials (BOM)." },
        { phaseIndex: 1, title: "FreeRTOS Initialization", expectedOutput: "Initialize FreeRTOS on ESP32; configure isolated tasks and queues for touch, relays, and network." },
        { phaseIndex: 1, title: "Touch Debounce Logic", expectedOutput: "Implement hardware debounce and auto-calibration logic for capacitive touch inputs." },
        { phaseIndex: 1, title: "Offline Logic Engine", expectedOutput: "Develop Edge AI engine to handle local schedules, scenes, and direct LAN control (mDNS/CoAP)." },
        { phaseIndex: 1, title: "AWS IoT Core MQTT", expectedOutput: "Implement AWS IoT Core MQTT client with mTLS authentication and secure X.509 storage in NVS." },
        { phaseIndex: 1, title: "OTA Update Mechanism", expectedOutput: "Develop robust OTA update mechanism utilizing ESP32 dual-bank (A/B) partitions with rollback." },
        { phaseIndex: 2, title: "AWS IoT Provisioning", expectedOutput: "Provision AWS IoT Core registry and define AWS IoT Device Shadows for state sync." },
        { phaseIndex: 2, title: "AWS IoT Rules & DynamoDB", expectedOutput: "Set up AWS IoT Rules Engine to route telemetry and offline-sync logs to DynamoDB." },
        { phaseIndex: 2, title: "AWS Lambda Functions", expectedOutput: "Develop Node.js Lambda functions to handle remote state changes and user pairing logic." },
        { phaseIndex: 2, title: "API Gateway & Cognito", expectedOutput: "Implement secure API Gateway with Amazon Cognito for user authentication and JWT validation." },
        { phaseIndex: 3, title: "Flutter App Pairing", expectedOutput: "Develop Flutter UI for seamless device pairing using BLE or ESP Touch (SmartConfig)." },
        { phaseIndex: 3, title: "Real-time State Sync", expectedOutput: "Implement real-time state sync in Flutter using MQTT over WebSockets." },
        { phaseIndex: 3, title: "Offline Mode Fallback", expectedOutput: "Build Offline Mode network fallback to auto-detect internet loss and switch to local LAN API." },
        { phaseIndex: 3, title: "Admin Web Dashboard", expectedOutput: "Design React-based dashboard for fleet health, OTA updates, and support tickets." },
        { phaseIndex: 4, title: "Electrical Load Testing", expectedOutput: "Run 4x relays at maximum 10A inductive/resistive loads continuously for 48 hours." },
        { phaseIndex: 4, title: "Thermal Dissipation Testing", expectedOutput: "Install prototype in concrete wall box and monitor ESP32/power module temps under full load." },
        { phaseIndex: 4, title: "Network Resilience Testing", expectedOutput: "Artificially drop internet to verify Offline Logic response time and auto-reconnect sequence." },
        { phaseIndex: 4, title: "EMI/EMC Pre-compliance", expectedOutput: "Perform surge testing on AC input and electrostatic discharge (ESD) testing on glass panel." },
        { phaseIndex: 5, title: "Pilot Batch (100 units)", expectedOutput: "Order 100-unit Pilot Batch (PCBA); perform visual and AOI inspection for soldering defects." },
        { phaseIndex: 5, title: "Flashing Jig Development", expectedOutput: "Develop custom pogo-pin flashing jig for rapid bootloader, firmware, and certs flashing." },
        { phaseIndex: 5, title: "Mechanical Assembly", expectedOutput: "Fit PCBAs into fire-retardant PC enclosures and securely attach tempered glass touch panels." },
        { phaseIndex: 5, title: "End-of-Line (EOL) Testing", expectedOutput: "Run automated test script on all 100 units to verify touch, relays, Wi-Fi MAC, and QA sign-off." }
      ];

      tasksData.forEach(t => {
        const ref = doc(collection(db, 'tasks'));
        batch.set(ref, {
          phaseId: phaseRefs[t.phaseIndex].id,
          title: t.title,
          expectedOutput: t.expectedOutput,
          status: 'Pending',
          assignedTo: ''
        });
      });

      await batch.commit();
      setShowSeedConfirm(false);
      setSeedSuccessMessage('SPX Smart Switch seeded successfully!');
      setSeedSuccess(true);
      setTimeout(() => setSeedSuccess(false), 5000);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'products/seed');
    } finally {
      setIsSeeding(false);
    }
  };

  const handleSeedAirQualityData = async () => {
    setIsSeeding(true);
    try {
      const batch = writeBatch(db);

      const productRef = doc(collection(db, 'products'));
      batch.set(productRef, { 
        name: "Air Quality (CO2/VOC/PM2.5/Temp/Hum) (RS485 & Wi-Fi)", 
        description: "Multi-parameter indoor air quality sensor with NDIR CO2, MOX VOC/eCO2, Laser PM2.5/PM10, and Temp/Humidity sensors, dual RS485 Modbus RTU & Wi-Fi connectivity.", 
        status: "Active" 
      });

      const phasesData = [
        { name: "Hardware & Sensor Circuit Design", order: 1 },
        { name: "Power Subsystem & Signal Conditioning", order: 2 },
        { name: "Dual RS485 Modbus & Wi-Fi Connectivity", order: 3 },
        { name: "Embedded Firmware & Calibration Algorithms", order: 4 },
        { name: "Thermal Enclosure & Airflow Channel Design", order: 5 },
        { name: "QA, Chamber Calibration & Production Batch", order: 6 }
      ];

      const phaseRefs = phasesData.map(p => {
        const ref = doc(collection(db, 'phases'));
        batch.set(ref, { productId: productRef.id, name: p.name, order: p.order, status: 'Pending' });
        return ref;
      });

      const tasksData = [
        { phaseIndex: 0, title: "NDIR CO2 Sensor Subsystem Integration", expectedOutput: "Implement I2C/UART hardware interface for SCD30/MH-Z19 NDIR CO2 sensor with optical isolation and power stability filtering." },
        { phaseIndex: 0, title: "Laser PM2.5/PM10 Dust Sensor Circuit", expectedOutput: "Design active airflow intake interface and optical particle counter signal routing with noise reduction capacitors." },
        { phaseIndex: 0, title: "MOX VOC & eCO2 Sensor Conditioning", expectedOutput: "Integrate Sensirion SGP40 / MOX gas sensor with TVOC index baseline algorithms and steady voltage rail." },
        { phaseIndex: 0, title: "High-Precision Temp & Humidity Sensor Integration", expectedOutput: "Route SHT31/SHT40 digital sensor with thermal cutout barrier separating it from hot PCB trace areas." },
        { phaseIndex: 1, title: "Wide Input Step-Down Buck Converter", expectedOutput: "Design 9V-30V DC step-down regulator with ripple < 20mV for sensitive analog sensor power rails." },
        { phaseIndex: 1, title: "Sensor Power Gating Circuitry", expectedOutput: "Implement MOSFET power gating to individually power cycle gas and laser sensors during low-power modes." },
        { phaseIndex: 1, title: "Power Surge & TVS Protection", expectedOutput: "Add TVS protection diodes, self-resetting PTC fuses, and reverse polarity protection on power terminals." },
        { phaseIndex: 2, title: "Industrial Isolated RS485 Transceiver", expectedOutput: "Design galvanic isolated RS485 transceiver (SP3485/MAX14871) with fail-safe bias and 120-ohm DIP switch termination." },
        { phaseIndex: 2, title: "Wi-Fi 802.11 b/g/n & Bluetooth Module", expectedOutput: "Integrate ESP32-WROOM-32E module with optimized 2.4GHz PCB trace antenna impedance matching." },
        { phaseIndex: 2, title: "Dual-Channel Telemetry Dispatcher", expectedOutput: "Develop dual-protocol architecture streaming Modbus RTU over RS485 and MQTT over Wi-Fi concurrently." },
        { phaseIndex: 3, title: "Automatic Baseline Calibration (ABC) Engine", expectedOutput: "Implement firmware ABC routine for CO2 drift correction and non-volatile memory (NVS) baseline storage." },
        { phaseIndex: 3, title: "Temp & Humidity Drift Compensation Algorithm", expectedOutput: "Apply thermal drift math models to correct VOC and PM2.5 concentration calculations in real-time." },
        { phaseIndex: 3, title: "Modbus RTU Register Map Implementation", expectedOutput: "Implement 32 Modbus holding registers for gas concentrations, temperature, humidity, and status flags." },
        { phaseIndex: 3, title: "Wi-Fi Provisioning & MQTT Client", expectedOutput: "Build web portal / BLE provisioning for Wi-Fi credentials and secure AWS/Mosquitto MQTT telemetry." },
        { phaseIndex: 4, title: "3D Enclosure CAD & Thermal Ventilation Channels", expectedOutput: "Design wall-mounted enclosure with passive airflow chimneys separating internal heating from SHT sensor." },
        { phaseIndex: 4, title: "Airflow CFD Simulation & Particle Intake Optimization", expectedOutput: "Simulate air velocity across laser PM2.5 intake and gas diffusion chamber to prevent stagnant air pockets." },
        { phaseIndex: 5, title: "Environmental Gas Chamber Calibration Test", expectedOutput: "Validate CO2 0-5000ppm and PM2.5 0-500ug/m3 accuracy against laboratory reference calibration sensors." },
        { phaseIndex: 5, title: "RS485 Long Cable Run Immunity Test", expectedOutput: "Verify 100m+ RS485 Modbus cable communication with zero packet loss under industrial EMI noise." },
        { phaseIndex: 5, title: "Pilot Batch Production (50 Units)", expectedOutput: "Assemble and flash 50 pilot units; run automated end-of-line (EOL) functional and calibration test." }
      ];

      tasksData.forEach(t => {
        const ref = doc(collection(db, 'tasks'));
        batch.set(ref, {
          phaseId: phaseRefs[t.phaseIndex].id,
          title: t.title,
          expectedOutput: t.expectedOutput,
          status: 'Pending',
          assignedTo: ''
        });
      });

      await batch.commit();
      setShowSeedConfirm(false);
      setSeedSuccessMessage('Air Quality Sensor (RS485 & Wi-Fi) seeded successfully!');
      setSeedSuccess(true);
      setTimeout(() => setSeedSuccess(false), 5000);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'products/seed-air-quality');
    } finally {
      setIsSeeding(false);
    }
  };

  const handleSeedHumanPresenceData = async () => {
    setIsSeeding(true);
    try {
      const batch = writeBatch(db);

      const productRef = doc(collection(db, 'products'));
      batch.set(productRef, { 
        name: "Human Presence Sensor (RS485 & Wi-Fi)", 
        description: "High-sensitivity human presence sensor combining 24GHz mmWave radar (micro-motion, breathing & target distance) and PIR motion detector with dual RS485 Modbus & Wi-Fi communication.", 
        status: "Active" 
      });

      const phasesData = [
        { name: "Hardware & Radar Sensor Circuitry", order: 1 },
        { name: "Power Regulation & Terminal Protection", order: 2 },
        { name: "Dual RS485 & Wi-Fi Communication", order: 3 },
        { name: "Embedded Firmware & Radar Signal Processing", order: 4 },
        { name: "Optics, Lens & Mounting Enclosure", order: 5 },
        { name: "Field Tuning, Calibration & Pilot Batch", order: 6 }
      ];

      const phaseRefs = phasesData.map(p => {
        const ref = doc(collection(db, 'phases'));
        batch.set(ref, { productId: productRef.id, name: p.name, order: p.order, status: 'Pending' });
        return ref;
      });

      const tasksData = [
        { phaseIndex: 0, title: "24GHz mmWave Radar Interfacing", expectedOutput: "Integrate 24GHz FMCW mmWave radar transceiver (LD2410/24GHz) via high-speed UART with noise filtering." },
        { phaseIndex: 0, title: "Dual-Zone PIR Motion Sensor Circuit", expectedOutput: "Design PIR sensor amplifier circuit with Fresnel lens focus for instant motion detection." },
        { phaseIndex: 0, title: "Ambient Light Sensor (LUX) Integration", expectedOutput: "Integrate photodiode LUX sensor for daylight-harvesting light control automation." },
        { phaseIndex: 0, title: "RGB Status Indicator & Config Micro-Button", expectedOutput: "Route RGB LED and multi-function tactile button for local status display and factory reset." },
        { phaseIndex: 1, title: "Wide Input DC Power Supply Step-Down", expectedOutput: "Step down 12V-24V DC input to stable 3.3V system rail with ultra-low noise LDO for radar RF stage." },
        { phaseIndex: 1, title: "ESD & Transient Surge Protection", expectedOutput: "Install TVS protection array and resettable fuses on RS485 lines and power terminals." },
        { phaseIndex: 2, title: "RS485 Modbus Transceiver Stage", expectedOutput: "Implement half-duplex RS485 hardware interface with DIP-switch address selection and termination." },
        { phaseIndex: 2, title: "Wi-Fi Module & Antenna Ground Plane Layout", expectedOutput: "Integrate Wi-Fi module with RF ground plane cutout to maximize signal range." },
        { phaseIndex: 2, title: "Local Direct Automation Engine", expectedOutput: "Develop edge trigger logic allowing direct RS485 relay triggering without cloud dependency." },
        { phaseIndex: 3, title: "Radar Target Distance & Motion DSP Engine", expectedOutput: "Implement FMCW range gate processing (0.75m to 6m) and static micro-motion breathing detection." },
        { phaseIndex: 3, title: "PIR + Radar Fusion Algorithm", expectedOutput: "Combine PIR fast-trigger with mmWave static presence hold to eliminate false off and false triggers." },
        { phaseIndex: 3, title: "Modbus Holding Register Map", expectedOutput: "Expose presence status, target distance, motion energy, lux value, and hold delays over Modbus RTU." },
        { phaseIndex: 3, title: "Wi-Fi Web Config & MQTT Shadow Sync", expectedOutput: "Build local web server for sensitivity tuning and AWS IoT device shadow synchronization." },
        { phaseIndex: 4, title: "Ceiling Recessed & Surface Mount Housing CAD", expectedOutput: "Design flush ceiling and wall mounting enclosure with snap-fit PIR Fresnel lens bezel." },
        { phaseIndex: 4, title: "RF Transparency & Dielectric Testing", expectedOutput: "Select RF-transparent plastic material (ABS/PC) to minimize 24GHz radar signal attenuation." },
        { phaseIndex: 5, title: "Living Room & Office Field Tuning", expectedOutput: "Run detection tests across seating, sleeping, and office environments to tune breathing sensitivity." },
        { phaseIndex: 5, title: "RS485 Industrial Cable Run Test", expectedOutput: "Validate Modbus RTU data reliability over 120m shielded twisted pair cable under heavy noise." },
        { phaseIndex: 5, title: "Pilot Batch Production (50 Units)", expectedOutput: "Flashing, testing, and assembling 50 pilot units with automated test jig certification." }
      ];

      tasksData.forEach(t => {
        const ref = doc(collection(db, 'tasks'));
        batch.set(ref, {
          phaseId: phaseRefs[t.phaseIndex].id,
          title: t.title,
          expectedOutput: t.expectedOutput,
          status: 'Pending',
          assignedTo: ''
        });
      });

      await batch.commit();
      setShowSeedConfirm(false);
      setSeedSuccessMessage('Human Presence Sensor (RS485 & Wi-Fi) seeded successfully!');
      setSeedSuccess(true);
      setTimeout(() => setSeedSuccess(false), 5000);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'products/seed-human-presence');
    } finally {
      setIsSeeding(false);
    }
  };

  const handleSeedBothSensorsData = async () => {
    setIsSeeding(true);
    try {
      await handleSeedAirQualityData();
      await handleSeedHumanPresenceData();
      setSeedSuccessMessage('Both Air Quality & Human Presence Sensors seeded successfully!');
      setSeedSuccess(true);
      setTimeout(() => setSeedSuccess(false), 5000);
    } catch (error) {
      console.error('Error seeding both sensors:', error);
    } finally {
      setIsSeeding(false);
      setShowSeedConfirm(false);
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="space-y-6 pb-20"
    >
      {/* Unified Products Hub Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
            {activeTab === 'catalog' && 'Products & Phases'}
            {activeTab === 'stages' && 'Product Stage Reports'}
            {activeTab === 'qc' && 'DVT & Pilot QC Gates'}
            {activeTab === 'pricing' && 'Product Pricing & BOM'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 font-medium">
            {activeTab === 'catalog' && 'Manage hardware products, development phases, and technical roadmaps.'}
            {activeTab === 'stages' && 'Hardware verification tracking across EVT, DVT, and PVT quality gates.'}
            {activeTab === 'qc' && '35 hardware/firmware verification gates and 60-unit pilot batch quality log.'}
            {activeTab === 'pricing' && 'BOM breakdown, unit COGS modeling, and wholesale/retail margin engine.'}
          </p>
        </div>

        <div role="tablist" aria-label="Products sections" className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200/70 overflow-x-auto max-w-full">
          {canEdit && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'catalog'}
              onClick={() => handleTabChange('catalog')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                activeTab === 'catalog'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Package className="w-4 h-4 text-primary" />
              <span>Products & Phases</span>
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'stages'}
            onClick={() => handleTabChange('stages')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
              activeTab === 'stages'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardList className="w-4 h-4 text-emerald-600" />
            <span>Stage Reports (EVT/DVT/PVT)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'qc'}
            onClick={() => handleTabChange('qc')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
              activeTab === 'qc'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ShieldCheck className="w-4 h-4 text-[#2098D0]" />
            <span>DVT &amp; Pilot QC</span>
          </button>
          {isAdmin && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'pricing'}
              onClick={() => handleTabChange('pricing')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                activeTab === 'pricing'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Calculator className="w-4 h-4 text-indigo-600" />
              <span>Product Pricing & BOM</span>
            </button>
          )}
        </div>
      </div>

      {activeTab === 'stages' && (
        <Suspense fallback={<div className="py-20 text-center text-xs font-semibold text-slate-500">Loading stage reports...</div>}>
          <ProductStageReport embedded />
        </Suspense>
      )}

      {activeTab === 'qc' && (
        <Suspense fallback={<div className="py-20 text-center text-xs font-semibold text-slate-500">Loading DVT &amp; Pilot QC...</div>}>
          <DvtPilotQcTab />
        </Suspense>
      )}

      {activeTab === 'pricing' && isAdmin && (
        <Suspense fallback={<div className="py-20 text-center text-xs font-semibold text-slate-500">Loading pricing engine...</div>}>
          <ProductPricing embedded />
        </Suspense>
      )}

      {activeTab === 'catalog' && canEdit && (
      <div className="space-y-8">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
          Catalog & Phase Provisioning
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={async () => {
                setIsSeeding(true);
                await restoreCompleteDatabase();
                setIsSeeding(false);
              }}
              disabled={isSeeding}
              className="inline-flex items-center px-4 py-2 border border-emerald-600 text-sm font-black rounded-xl text-white bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 focus:outline-none transition-all shadow-md shadow-emerald-600/20 cursor-pointer disabled:opacity-60"
              title="Restore and seed all products, boards, phases, tasks, and inventory"
            >
              <Database className="w-4 h-4 mr-2 text-white" />
              {isSeeding ? 'Restoring Database...' : 'Master Database Restore'}
            </button>
            <button
              onClick={() => {
                setSeedTarget('both');
                setShowSeedConfirm(true);
              }}
              disabled={isSeeding}
              className="inline-flex items-center px-3.5 py-2 border border-emerald-500/30 text-xs font-bold rounded-xl text-emerald-800 bg-emerald-50 hover:bg-emerald-100 focus:outline-none transition-all shadow-sm"
            >
              <Sparkles className="w-3.5 h-3.5 mr-1.5 text-emerald-600" />
              {isSeeding ? 'Generating...' : 'Seed New Sensors (AQ & Radar)'}
            </button>
            <button
              onClick={() => {
                setSeedTarget('air_quality');
                setShowSeedConfirm(true);
              }}
              disabled={isSeeding}
              className="inline-flex items-center px-3.5 py-2 border border-slate-200 text-xs font-semibold rounded-xl text-slate-700 bg-white hover:bg-slate-50 focus:outline-none transition-all shadow-sm"
            >
              <Database className="w-3.5 h-3.5 mr-1.5 text-indigo-600" />
              Seed Air Quality
            </button>
            <button
              onClick={() => {
                setSeedTarget('human_presence');
                setShowSeedConfirm(true);
              }}
              disabled={isSeeding}
              className="inline-flex items-center px-3.5 py-2 border border-slate-200 text-xs font-semibold rounded-xl text-slate-700 bg-white hover:bg-slate-50 focus:outline-none transition-all shadow-sm"
            >
              <Database className="w-3.5 h-3.5 mr-1.5 text-purple-600" />
              Seed Human Presence
            </button>
            <button
              onClick={() => {
                setSeedTarget('spx');
                setShowSeedConfirm(true);
              }}
              disabled={isSeeding}
              className="inline-flex items-center px-3.5 py-2 border border-slate-200 text-xs font-semibold rounded-xl text-slate-600 bg-slate-50 hover:bg-slate-100 focus:outline-none transition-all shadow-sm"
            >
              <Database className="w-3.5 h-3.5 mr-1.5 text-slate-500" />
              Seed SPX
            </button>
          </div>
        )}
      </div>

      {seedSuccess && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl flex items-center shadow-sm animate-in fade-in slide-in-from-top-4">
          <CheckSquare className="w-5 h-5 mr-3 text-emerald-600 shrink-0" />
          <span className="font-semibold text-sm">{seedSuccessMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-8">
        {/* Management Forms - Left Column */}
        {isAdmin && (
          <div className="xl:col-span-1 space-y-8">

            {/* Add Product Form */}
            <motion.div 
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.4, delay: 0.1 }}
              className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200"
            >
            <div className="flex items-center mb-6">
              <div className="p-2 bg-primary/10 rounded-lg mr-3">
                <Package className="w-5 h-5 text-primary" />
              </div>
              <h2 className="text-xl font-bold text-slate-800">New Product</h2>
            </div>

            <form onSubmit={handleAddProduct} className="space-y-5">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Product Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Smart Hub v2"
                  className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-primary focus:ring-primary sm:text-sm p-3 border transition-all"
                  value={newProduct.name}
                  onChange={(e) => setNewProduct({ ...newProduct, name: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Description</label>
                <textarea
                  required
                  rows={3}
                  placeholder="Describe the product's core features..."
                  className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-primary focus:ring-primary sm:text-sm p-3 border transition-all"
                  value={newProduct.description}
                  onChange={(e) => setNewProduct({ ...newProduct, description: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-primary focus:ring-primary sm:text-sm p-3 border transition-all"
                    value={newProduct.status}
                    onChange={(e) => setNewProduct({ ...newProduct, status: e.target.value })}
                  >
                    <option value="Active">Active</option>
                    <option value="Completed">Completed</option>
                    <option value="On Hold">On Hold</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Owner</label>
                  <select
                    className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-primary focus:ring-primary sm:text-sm p-3 border transition-all"
                    value={newProduct.ownerId}
                    onChange={(e) => setNewProduct({ ...newProduct, ownerId: e.target.value })}
                  >
                    <option value="">Select an owner...</option>
                    {users.map(u => (
                      <option key={u.id} value={u.uid}>{u.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">Product Image</label>
                <div className="flex items-center space-x-4">
                  {newProduct.imageUrl ? (
                    <div className="relative w-24 h-24 group">
                      <img 
                        src={newProduct.imageUrl} 
                        alt="Preview" 
                        className="w-full h-full object-cover rounded-2xl border border-slate-200 shadow-sm"
                        referrerPolicy="no-referrer"
                      />
                      <button
                        type="button"
                        onClick={() => setNewProduct({ ...newProduct, imageUrl: '' })}
                        className="absolute -top-2 -right-2 bg-white text-rose-600 rounded-full p-1.5 hover:bg-rose-50 transition-all shadow-md border border-rose-100"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <label className="flex flex-col items-center justify-center w-24 h-24 border-2 border-dashed border-slate-200 rounded-2xl cursor-pointer hover:border-primary/40 hover:bg-primary/10 transition-all group">
                      <div className="flex flex-col items-center justify-center">
                        <Upload className="w-6 h-6 text-slate-400 group-hover:text-primary transition-colors" />
                        <span className="text-[10px] text-slate-400 mt-1 font-medium">Upload</span>
                      </div>
                      <input 
                        type="file" 
                        className="hidden" 
                        accept="image/*"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleImageUpload(file);
                        }}
                        disabled={isUploading}
                      />
                    </label>
                  )}
                  <div className="flex-1">
                    {isUploading ? (
                      <div className="space-y-2">
                        <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                          <div 
                            className="bg-primary h-full transition-all duration-300 ease-out" 
                            style={{ width: `${uploadProgress}%` }}
                          ></div>
                        </div>
                          <p className="text-xs font-semibold text-primary">Uploading {uploadProgress || 0}%</p>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400 leading-relaxed">
                        {newProduct.imageUrl ? 'Image ready for product creation.' : 'High-quality images help team members identify products easily.'}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={generateProductStructureWithAI}
                  disabled={isGenerating}
                  className="flex-1 inline-flex justify-center items-center py-3 px-4 border border-primary/20 shadow-sm text-sm font-bold rounded-xl text-primary bg-primary/10 hover:bg-primary/20 focus:outline-none transition-all"
                >
                  <Sparkles className="w-4 h-4 mr-2" />
                  {isGenerating ? 'Generating...' : 'Generate with AI'}
                </button>
                <button
                  type="submit"
                  className="flex-1 inline-flex justify-center items-center py-3 px-4 border border-transparent shadow-sm text-sm font-bold rounded-xl text-white bg-primary hover:bg-primary-dark focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary transition-all"
                >
                  <Plus className="w-5 h-5 mr-2" /> Create Product
                </button>
              </div>

              {generatedData && (
                <div className="mt-4 p-4 bg-primary/5 rounded-xl border border-primary/10">
                  <h3 className="text-sm font-semibold text-primary mb-2 flex items-center">
                    <Sparkles className="w-4 h-4 mr-1.5" /> AI Generated Phases & Tasks Preview
                  </h3>
                  <div className="space-y-3 max-h-60 overflow-y-auto pr-2">
                    {generatedData.phases.map((phase: any, index: number) => (
                      <div key={index} className="bg-white p-3 rounded-lg shadow-sm border border-slate-100">
                        <p className="font-medium text-slate-800 text-sm">{phase.order}. {phase.name}</p>
                        <ul className="mt-2 space-y-1 pl-4 border-l-2 border-slate-100">
                          {phase.tasks.map((task: any, tIndex: number) => (
                            <li key={tIndex} className="text-xs text-slate-600 list-none relative">
                              <span className="absolute -left-5 top-1.5 w-1.5 h-1.5 rounded-full bg-slate-300"></span>
                              <span className="font-semibold">{task.title}</span> - {task.expectedOutput}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-slate-500 mt-3 text-center">Click 'Create Product' to save this structure.</p>
                </div>
              )}
            </form>
          </motion.div>

          {/* Add Phase Form */}
          <motion.div 
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.4, delay: 0.2 }}
            className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200"
          >
            <div className="flex items-center mb-6">
              <div className="p-2 bg-accent/10 rounded-lg mr-3">
                <Layers className="w-5 h-5 text-accent" />
                </div>
                <h2 className="text-xl font-bold text-slate-800">New Phase</h2>
              </div>

              <form onSubmit={handleAddPhase} className="space-y-5">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Select Product</label>
                <select
                  required
                  className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-accent focus:ring-accent sm:text-sm p-3 border transition-all"
                  value={newPhase.productId}
                  onChange={(e) => setNewPhase({ ...newPhase, productId: e.target.value })}
                >
                  <option value="" disabled>Choose a product...</option>
                  {products.map(p => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Phase Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Prototype Testing"
                  className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-accent focus:ring-accent sm:text-sm p-3 border transition-all"
                  value={newPhase.name}
                  onChange={(e) => setNewPhase({ ...newPhase, name: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Order Index</label>
                  <input
                    type="number"
                    required
                    min="0"
                    className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-accent focus:ring-accent sm:text-sm p-3 border transition-all"
                    value={newPhase.order}
                    onChange={(e) => setNewPhase({ ...newPhase, order: parseInt(e.target.value) || 0 })}
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-accent focus:ring-accent sm:text-sm p-3 border transition-all"
                    value={newPhase.status}
                    onChange={(e) => setNewPhase({ ...newPhase, status: e.target.value })}
                  >
                    <option value="Pending">Pending</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Completed">Completed</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Owner</label>
                  <select
                    className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-accent focus:ring-accent sm:text-sm p-3 border transition-all"
                    value={newPhase.ownerId}
                    onChange={(e) => setNewPhase({ ...newPhase, ownerId: e.target.value })}
                  >
                    <option value="">Select an owner...</option>
                    {users.map(u => (
                      <option key={u.id} value={u.uid}>{u.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Dependency Phase</label>
                  <select
                    className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-accent focus:ring-accent sm:text-sm p-3 border transition-all"
                    value={newPhase.dependencyPhaseId}
                    onChange={(e) => setNewPhase({ ...newPhase, dependencyPhaseId: e.target.value })}
                  >
                    <option value="">None</option>
                    {phases.filter(p => p.productId === newPhase.productId).map(p => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <button
                type="submit"
                className="w-full inline-flex justify-center items-center py-3 px-4 border border-transparent shadow-sm text-sm font-bold rounded-xl text-white bg-accent hover:bg-accent-dark focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-accent transition-all"
              >
                <Plus className="w-5 h-5 mr-2" /> Add Phase
              </button>
            </form>
          </motion.div>
          </div>
        )}

        {/* Product Grid & Phases - Right Column */}
        <div className={`space-y-8 ${isAdmin ? 'xl:col-span-2' : 'xl:col-span-3'}`}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <AnimatePresence>
            {products.map((product, index) => (
              <motion.div 
                key={product.id} 
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ duration: 0.3, delay: index * 0.1 }}
                className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden flex flex-col group hover:shadow-md transition-all"
              >
                <div className="relative h-48 bg-slate-100 overflow-hidden">
                  {product.imageUrl ? (
                    <img 
                      src={product.imageUrl} 
                      alt={product.name} 
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" 
                      referrerPolicy="no-referrer" 
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-50 to-slate-100">
                      <Package className="w-12 h-12 text-slate-300" />
                    </div>
                  )}
                  <div className="absolute top-4 right-4 flex space-x-2">
                    {isAdmin && (
                       <>
                        <button
                          onClick={() => setEditingProduct(product)}
                          className="p-2 bg-white/90 backdrop-blur-sm text-slate-600 hover:text-primary rounded-lg shadow-sm transition-all"
                          title="Edit Product"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => setProductToDelete(product.id)}
                          className="p-2 bg-white/90 backdrop-blur-sm text-slate-600 hover:text-rose-600 rounded-lg shadow-sm transition-all"
                          title="Delete Product"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                  <div className="absolute bottom-4 left-4">
                    <span className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-bold shadow-sm backdrop-blur-md ${
                      product.status === 'Active' ? 'bg-emerald-500/90 text-white' :
                      product.status === 'Completed' ? 'bg-primary/90 text-white' :
                      'bg-amber-500/90 text-white'
                    }`}>
                      {product.status}
                    </span>
                  </div>
                </div>
                
                <div className="p-6 flex-1 flex flex-col">
                  <h3 className="text-xl font-bold text-slate-900 mb-2">{product.name}</h3>
                  <p className="text-sm text-slate-500 line-clamp-2 mb-4 flex-1">{product.description}</p>
                  
                  <div className="bg-slate-50 border border-slate-100 rounded-xl p-3 mb-4 flex justify-between items-center">
                    <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Est. Hardware Cost</span>
                    <span className="text-sm font-black text-indigo-700">EGP {calculateBomCost(product.id).toLocaleString()}</span>
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-400 uppercase tracking-wider">
                      <span>Development Phases</span>
                      <span>{phases.filter(p => p.productId === product.id).length} Total</span>
                    </div>
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1 custom-scrollbar">
                      {phases.filter(p => p.productId === product.id).map(phase => (
                        <div key={phase.id} className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-100 group/phase">
                          <div className="flex items-center min-w-0">
                            <span className="w-6 h-6 flex items-center justify-center bg-white text-slate-500 text-[10px] font-bold rounded-lg border border-slate-200 mr-3 flex-shrink-0">
                              {phase.order}
                            </span>
                            <span className="text-sm font-semibold text-slate-700 truncate">{phase.name}</span>
                          </div>
                          <div className="flex items-center space-x-2 ml-3">
                            <StatusBadge status={phase.status} variant="dot" />
                            <div className="hidden group-hover/phase:flex items-center space-x-1">
                              {isAdmin && (
                                <>
                                  <button
                                    onClick={() => setEditingPhase(phase)}
                                    className="p-1 text-slate-400 hover:text-accent transition-colors"
                                  >
                                    <Edit2 className="w-3 h-3" />
                                  </button>
                                  <button
                                    onClick={() => setPhaseToDelete(phase.id)}
                                    className="p-1 text-slate-400 hover:text-rose-600 transition-colors"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                      {phases.filter(p => p.productId === product.id).length === 0 && (
                        <p className="text-xs text-slate-400 italic py-2">No phases added yet.</p>
                      )}
                    </div>
                  </div>
                </div>
              </motion.div>
            ))}
            </AnimatePresence>
            {products.length === 0 && (
              <div className="md:col-span-2 py-20 bg-white rounded-2xl border-2 border-dashed border-slate-200 flex flex-col items-center justify-center text-center px-4">
                <div className="p-4 bg-slate-50 rounded-full mb-4">
                  <Package className="w-12 h-12 text-slate-300" />
                </div>
                <h3 className="text-lg font-bold text-slate-900">No Products Found</h3>
                <p className="text-slate-500 max-w-xs mt-2">Start by creating your first hardware product or use the seed button to generate a sample project.</p>
              </div>
            )}
          </div>
        </div>
      </div>
      </div>
      )}

      {/* Seed Confirmation Modal */}
      <ModalShell isOpen={showSeedConfirm} onClose={() => setShowSeedConfirm(false)} backdropClassName="bg-black/60 backdrop-blur-sm">
        <motion.div 
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden flex flex-col"
        >
            <div className="p-6 text-center">
              <div className="w-16 h-16 bg-emerald-50 rounded-full flex items-center justify-center mx-auto mb-4 border border-emerald-100">
                <Sparkles className="w-8 h-8 text-emerald-600" />
              </div>
              <h3 className="text-xl font-bold text-slate-900 mb-2">
                {seedTarget === 'both' && 'Seed Both Air Quality & Human Presence Sensors?'}
                {seedTarget === 'air_quality' && 'Seed Air Quality Sensor (RS485 & Wi-Fi)?'}
                {seedTarget === 'human_presence' && 'Seed Human Presence Sensor (RS485 & Wi-Fi)?'}
                {seedTarget === 'spx' && 'Seed SPX Smart Switch Project?'}
              </h3>
              <p className="text-slate-500 text-sm leading-relaxed mb-6">
                {seedTarget === 'both' && 'This will automatically create both "Air Quality Sensor" and "Human Presence Sensor" with complete hardware, power, RS485/Wi-Fi connectivity, firmware calibration, enclosure CAD, and testing phases and tasks.'}
                {seedTarget === 'air_quality' && 'This will create the "Air Quality (CO2/VOC/PM2.5/Temp/Hum) (RS485 & Wi-Fi)" product, 6 development phases, and 19 detailed technical tasks.'}
                {seedTarget === 'human_presence' && 'This will create the "Human Presence Sensor (RS485 & Wi-Fi)" product (24GHz mmWave radar + PIR), 6 development phases, and 18 detailed technical tasks.'}
                {seedTarget === 'spx' && 'This will create the "SPX Smart Switch" product, 6 development phases, and 26 technical tasks.'}
              </p>
            </div>
            <div className="px-6 py-4 bg-slate-50 flex flex-col sm:flex-row-reverse gap-3">
              <button
                onClick={() => {
                  if (seedTarget === 'both') handleSeedBothSensorsData();
                  else if (seedTarget === 'air_quality') handleSeedAirQualityData();
                  else if (seedTarget === 'human_presence') handleSeedHumanPresenceData();
                  else handleSeedSPXData();
                }}
                disabled={isSeeding}
                className="w-full sm:w-auto inline-flex justify-center py-3 px-6 border border-transparent shadow-sm text-sm font-bold rounded-xl text-white bg-emerald-600 hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-emerald-500 transition-all"
              >
                {isSeeding ? 'Generating...' : 'Yes, Seed Data'}
              </button>
              <button
                onClick={() => setShowSeedConfirm(false)}
                className="w-full sm:w-auto inline-flex justify-center py-3 px-6 border border-slate-300 shadow-sm text-sm font-bold rounded-xl text-slate-700 bg-white hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-slate-400 transition-all"
              >
                Cancel
              </button>
            </div>
        </motion.div>
      </ModalShell>

      {/* Delete Product Modal */}
      <AnimatePresence>
      {productToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden flex flex-col"
          >
            <div className="p-6 text-center">
              <div className="w-16 h-16 bg-rose-50 rounded-full flex items-center justify-center mx-auto mb-4">
                <Trash2 className="w-8 h-8 text-rose-600" />
              </div>
              <h3 className="text-xl font-bold text-slate-900 mb-2">Delete Product?</h3>
              <p className="text-slate-500">Are you sure you want to delete this product? All associated phases and tasks will remain but might become orphaned. This action cannot be undone.</p>
            </div>
            <div className="px-6 py-4 bg-slate-50 flex flex-col sm:flex-row-reverse gap-3">
              <button
                onClick={confirmDeleteProduct}
                className="w-full sm:w-auto inline-flex justify-center py-3 px-6 border border-transparent shadow-sm text-sm font-bold rounded-xl text-white bg-rose-600 hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-rose-500 transition-all"
              >
                Delete Product
              </button>
              <button
                onClick={() => setProductToDelete(null)}
                className="w-full sm:w-auto inline-flex justify-center py-3 px-6 border border-slate-300 shadow-sm text-sm font-bold rounded-xl text-slate-700 bg-white hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary transition-all"
              >
                Cancel
              </button>
            </div>
          </motion.div>
        </div>
      )}
      </AnimatePresence>

      {/* Delete Phase Modal */}
      <AnimatePresence>
      {phaseToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden flex flex-col"
          >
            <div className="p-6 text-center">
              <div className="w-16 h-16 bg-rose-50 rounded-full flex items-center justify-center mx-auto mb-4">
                <Layers className="w-8 h-8 text-rose-600" />
              </div>
              <h3 className="text-xl font-bold text-slate-900 mb-2">Delete Phase?</h3>
              <p className="text-slate-500">Are you sure you want to delete this phase? This will remove it from the product development timeline.</p>
            </div>
            <div className="px-6 py-4 bg-slate-50 flex flex-col sm:flex-row-reverse gap-3">
              <button
                onClick={confirmDeletePhase}
                className="w-full sm:w-auto inline-flex justify-center py-3 px-6 border border-transparent shadow-sm text-sm font-bold rounded-xl text-white bg-rose-600 hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-rose-500 transition-all"
              >
                Delete Phase
              </button>
              <button
                onClick={() => setPhaseToDelete(null)}
                className="w-full sm:w-auto inline-flex justify-center py-3 px-6 border border-slate-300 shadow-sm text-sm font-bold rounded-xl text-slate-700 bg-white hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary transition-all"
              >
                Cancel
              </button>
            </div>
          </motion.div>
        </div>
      )}
      </AnimatePresence>

      {/* Edit Product Modal */}
      <AnimatePresence>
      {editingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="bg-white rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden flex flex-col"
          >
            <div className="px-6 py-5 border-b border-slate-100 flex justify-between items-center bg-white">
              <div className="flex items-center">
                <div className="p-2 bg-primary/10 rounded-lg mr-3">
                  <Package className="w-5 h-5 text-primary" />
                </div>
                <h3 className="text-xl font-bold text-slate-900">Edit Product</h3>
              </div>
              <button 
                onClick={() => setEditingProduct(null)} 
                className="text-slate-400 hover:text-slate-600 transition-colors p-2 rounded-full hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <form onSubmit={handleUpdateProduct} className="flex flex-col">
              <div className="p-8 space-y-6 max-h-[70vh] overflow-y-auto custom-scrollbar">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Product Name</label>
                  <input
                    type="text"
                    required
                    className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-primary focus:ring-primary sm:text-sm p-3 border transition-all"
                    value={editingProduct.name}
                    onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Description</label>
                  <textarea
                    required
                    rows={3}
                    className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-primary focus:ring-primary sm:text-sm p-3 border transition-all"
                    value={editingProduct.description}
                    onChange={(e) => setEditingProduct({ ...editingProduct, description: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-primary focus:ring-primary sm:text-sm p-3 border transition-all"
                    value={editingProduct.status}
                    onChange={(e) => setEditingProduct({ ...editingProduct, status: e.target.value })}
                  >
                    <option value="Active">Active</option>
                    <option value="Completed">Completed</option>
                    <option value="On Hold">On Hold</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-3">Product Image</label>
                  <div className="flex items-center space-x-6 p-4 bg-slate-50 rounded-2xl border border-slate-100">
                    {editingProduct.imageUrl ? (
                      <div className="relative w-32 h-32 group flex-shrink-0">
                        <img 
                          src={editingProduct.imageUrl} 
                          alt="Preview" 
                          className="w-full h-full object-cover rounded-xl border border-slate-200 shadow-sm"
                          referrerPolicy="no-referrer"
                        />
                        <button
                          type="button"
                          onClick={() => setEditingProduct({ ...editingProduct, imageUrl: '' })}
                          className="absolute -top-2 -right-2 bg-white text-rose-600 rounded-full p-2 hover:bg-rose-50 transition-all shadow-md border border-rose-100"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <label className="flex flex-col items-center justify-center w-32 h-32 border-2 border-dashed border-slate-300 rounded-xl cursor-pointer hover:border-primary/40 hover:bg-primary/10 transition-all group flex-shrink-0">
                        <div className="flex flex-col items-center justify-center">
                          <Upload className="w-8 h-8 text-slate-400 group-hover:text-primary transition-colors" />
                          <span className="text-xs text-slate-400 mt-2 font-bold">Upload</span>
                        </div>
                        <input 
                          type="file" 
                          className="hidden" 
                          accept="image/*"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) handleImageUpload(file, true);
                          }}
                          disabled={isUploading}
                        />
                      </label>
                    )}
                    <div className="flex-1">
                      {isUploading ? (
                        <div className="space-y-3">
                          <div className="w-full bg-white rounded-full h-3 overflow-hidden border border-slate-100">
                            <div 
                              className="bg-primary h-full transition-all duration-300 ease-out" 
                              style={{ width: `${uploadProgress}%` }}
                            ></div>
                          </div>
                          <p className="text-sm font-bold text-primary">Uploading {uploadProgress}%</p>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <p className="text-sm font-bold text-slate-700">
                            {editingProduct.imageUrl ? 'Image Updated' : 'No Image Selected'}
                          </p>
                          <p className="text-xs text-slate-400 leading-relaxed">
                            {editingProduct.imageUrl ? 'You can replace this image by clicking upload.' : 'Upload a high-quality product image to represent this project.'}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              
              <div className="px-8 py-5 border-t border-slate-100 bg-slate-50 flex flex-col sm:flex-row-reverse gap-3">
                <button
                  type="submit"
                  className="w-full sm:w-auto inline-flex justify-center py-3 px-8 border border-transparent shadow-sm text-sm font-bold rounded-xl text-white bg-primary hover:bg-primary-dark focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary transition-all"
                >
                  Save Changes
                </button>
                <button
                  type="button"
                  onClick={() => setEditingProduct(null)}
                  className="w-full sm:w-auto inline-flex justify-center py-3 px-8 border border-slate-300 shadow-sm text-sm font-bold rounded-xl text-slate-700 bg-white hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary transition-all"
                >
                  Cancel
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
      </AnimatePresence>

      {/* Edit Phase Modal */}
      <AnimatePresence>
      {editingPhase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden flex flex-col"
          >
            <div className="px-6 py-5 border-b border-slate-100 flex justify-between items-center bg-white">
              <div className="flex items-center">
                <div className="p-2 bg-accent/10 rounded-lg mr-3">
                  <Layers className="w-5 h-5 text-accent" />
                </div>
                <h3 className="text-xl font-bold text-slate-900">Edit Phase</h3>
              </div>
              <button 
                onClick={() => setEditingPhase(null)} 
                className="text-slate-400 hover:text-slate-600 transition-colors p-2 rounded-full hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <form onSubmit={handleUpdatePhase} className="flex flex-col">
              <div className="p-8 space-y-6">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Select Product</label>
                  <select
                    required
                    className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-accent focus:ring-accent sm:text-sm p-3 border transition-all"
                    value={editingPhase.productId}
                    onChange={(e) => setEditingPhase({ ...editingPhase, productId: e.target.value })}
                  >
                    {products.map(p => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Phase Name</label>
                  <input
                    type="text"
                    required
                    className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-accent focus:ring-accent sm:text-sm p-3 border transition-all"
                    value={editingPhase.name}
                    onChange={(e) => setEditingPhase({ ...editingPhase, name: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1">Order Index</label>
                    <input
                      type="number"
                      required
                      min="0"
                      className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-accent focus:ring-accent sm:text-sm p-3 border transition-all"
                      value={editingPhase.order}
                      onChange={(e) => setEditingPhase({ ...editingPhase, order: parseInt(e.target.value) || 0 })}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1">Status</label>
                    <select
                      className="block w-full rounded-xl border-slate-300 shadow-sm focus:border-accent focus:ring-accent sm:text-sm p-3 border transition-all"
                      value={editingPhase.status || 'Pending'}
                      onChange={(e) => setEditingPhase({ ...editingPhase, status: e.target.value })}
                    >
                      <option value="Pending">Pending</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Completed">Completed</option>
                    </select>
                  </div>
                </div>
              </div>
              
              <div className="px-8 py-5 border-t border-slate-100 bg-slate-50 flex flex-col sm:flex-row-reverse gap-3">
                <button
                  type="submit"
                  className="w-full sm:w-auto inline-flex justify-center py-3 px-8 border border-transparent shadow-sm text-sm font-bold rounded-xl text-white bg-accent hover:bg-accent-dark focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-accent transition-all"
                >
                  Save Changes
                </button>
                <button
                  type="button"
                  onClick={() => setEditingPhase(null)}
                  className="w-full sm:w-auto inline-flex justify-center py-3 px-8 border border-slate-300 shadow-sm text-sm font-bold rounded-xl text-slate-700 bg-white hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-accent transition-all"
                >
                  Cancel
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
      </AnimatePresence>
    </motion.div>
  );
}
