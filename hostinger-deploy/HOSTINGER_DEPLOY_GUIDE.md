# دليل نشر Smart Pyramids Lab على استضافة Hostinger

الملف الجاهز للرفع: **`hostinger-deploy/smart-pyramids-lab-hostinger.zip`** (يحتوي على نسخة الـ Production الجاهزة `dist/server.cjs` + واجهة React بدون `node_modules` أو أسرار محلية).

---

## الخيار (أ): لو استضافتك Hostinger **Business / Cloud (Node.js Web App في hPanel)**
1. من **hPanel → Websites → Add Website → Node.js Web App** (أو Subdomain مثل `lab.smartpyramids.com`).
2. ارفع ملف **`smart-pyramids-lab-hostinger.zip`** وفك الضغط جوا مجلد التطبيق.
3. في إعدادات التطبيق:
   - **Node.js Version:** `22.x`
   - **Entry Point / Startup File:** `app.cjs` (أو `dist/server.cjs`)
   - **Build / Install Command:** `npm ci --omit=dev`
   - **Start Command:** `npm start`
4. أضف متغيرات البيئة (Environment Variables) من `.env.example` (أهمها: `NODE_ENV=production`، `GEMINI_API_KEY`، `SESSION_SECRET`، `APP_URL=https://lab.smartpyramids.com`، وإعدادات SMTP وGoogle Service Account إن وجدت).
5. شغّل التطبيق ثم أضف الدومين (`lab.smartpyramids.com`) في **Firebase Auth → Authorized domains**:  
   `https://console.firebase.google.com/project/teak-fin-484712-d7/authentication/settings`

---

## الخيار (ب): لو استضافتك Hostinger **VPS (Ubuntu + PM2 + Nginx)**
```bash
# 1) Create app directory and unzip uploaded bundle
mkdir -p /var/www/smart-pyramids-lab && cd /var/www/smart-pyramids-lab
unzip smart-pyramids-lab-hostinger.zip

# 2) Install production dependencies only
npm ci --omit=dev

# 3) Create .env file from .env.example and fill your keys
cp .env.example .env
nano .env

# 4) Start 24/7 with PM2
npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup

# 5) Configure Nginx reverse proxy + free SSL
sudo cp hostinger-deploy/nginx-lab.smartpyramids.com.conf /etc/nginx/sites-available/lab.smartpyramids.com
sudo ln -s /etc/nginx/sites-available/lab.smartpyramids.com /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d lab.smartpyramids.com
```

---

## الخطوة الأخيرة (إلزامية لتسجيل الدخول بـ Google):
بعد ما الرابط يشتغل (مثلاً `https://lab.smartpyramids.com`)، ضيف الدومين في:  
**Firebase Console → Authentication → Settings → Authorized domains** لمشروع `teak-fin-484712-d7`.
