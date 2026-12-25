/*
  AeroSense - ESP32 veri toplama yazılımı
  ---------------------------------------
  Donanım : ESP32-WROOM-32, 2 x MPU6050 (I2C 0x68 ve 0x69), 5 kg yük hücresi + HX711, MicroSD kart modülü (SPI)
  Çıktı   : 100 Hz, her satır  "zaman_ms,ivme1_g,ivme2_g,yuk_g"
            - USB seri port (115200 baud)
            - Wi-Fi WebSocket (ws://192.168.4.1:81/)  [isteğe bağlı]
            - MicroSD kart (CSV)                        [isteğe bağlı]

  Seri port komutları (Arduino Seri Monitör veya herhangi bir terminalden):
    z : ivmeölçer sıfır ofsetini yeniden ölç (titreşim kaynağı kapalı olmalı)
    t : yük hücresi darasını al
    k : yük hücresi ölçek katsayısını 100 g ile doğrula (100 g kütle yerleştirilmiş olmalı)
    s : SD kart kaydını başlat / durdur

  Gerekli kütüphaneler (Arduino IDE > Kütüphane Yöneticisi):
    - "HX711" (Bogdan Necula)
    - "WebSockets" (Markus Sattler)  -> yalnızca WIFI_ETKIN 1 ise
*/

#include <Wire.h>
#include <SPI.h>
#include <SD.h>
#include "HX711.h"

// ---------------- Ayarlar ----------------
#define WIFI_ETKIN   1          // 0 yapılırsa yalnızca USB seri kullanılır
#define SD_ETKIN     1          // 0 yapılırsa SD kart kullanılmaz

const char* AP_ADI   = "AeroSense";
const char* AP_SIFRE = "aerosense123";      // en az 8 karakter

const uint8_t MPU_IC = 0x68;   // İvmeölçer-1 (kök bölgesine yakın, AD0 = GND)
const uint8_t MPU_UC = 0x69;   // İvmeölçer-2 (uca yakın,      AD0 = 3.3V)

const int PIN_SDA = 21, PIN_SCL = 22;
const int PIN_HX_DT = 16, PIN_HX_SCK = 4;
const int PIN_SD_CS = 5;

const unsigned long ORNEK_ARALIGI_MS = 10;   // 100 Hz
float YUK_OLCEK = 420.0f;                    // HX711 ham -> gram (kalibrasyonla güncellenir)

// ---------------- Global ----------------
HX711 yuk;
float ofsIc = 0, ofsUc = 0;
float sonYuk = 0;
unsigned long oncekiMs = 0;
bool sdKayit = false;
File sdDosya;

#if WIFI_ETKIN
#include <WiFi.h>
#include <WebSocketsServer.h>
WebSocketsServer ws(81);
String wsTampon;
unsigned long wsSonGonderim = 0;
#endif

// ---------------- MPU6050 ----------------
void mpuBaslat(uint8_t adr) {
  Wire.beginTransmission(adr); Wire.write(0x6B); Wire.write(0x00); Wire.endTransmission();   // uyandır
  Wire.beginTransmission(adr); Wire.write(0x1C); Wire.write(0x08); Wire.endTransmission();   // ±4g
  Wire.beginTransmission(adr); Wire.write(0x1A); Wire.write(0x03); Wire.endTransmission();   // DLPF ~44 Hz
}

// Z ekseni ivmesi (g)
float mpuZ(uint8_t adr) {
  Wire.beginTransmission(adr); Wire.write(0x3F); Wire.endTransmission(false);
  Wire.requestFrom(adr, (uint8_t)2);
  if (Wire.available() < 2) return 0;
  int16_t ham = (Wire.read() << 8) | Wire.read();
  return ham / 8192.0f;   // ±4g aralığında 8192 LSB/g
}

void sifirOfset() {
  Serial.println("# Sifir ofset olculuyor (3 s), titresim kaynagini kapali tutun...");
  double s1 = 0, s2 = 0; int n = 0;
  unsigned long t0 = millis();
  while (millis() - t0 < 3000) { s1 += mpuZ(MPU_IC); s2 += mpuZ(MPU_UC); n++; delay(5); }
  ofsIc = s1 / n; ofsUc = s2 / n;
  Serial.printf("# Ofset: ic=%.4f g, uc=%.4f g\n", ofsIc, ofsUc);
}

void daraAl() {
  Serial.println("# Dara aliniyor...");
  yuk.tare(20);
  Serial.println("# Dara tamam");
}

void olcekDogrula(float bilinenGram) {
  float okunan = yuk.get_units(20);
  if (fabs(okunan) < 1) { Serial.println("# Kutle algilanmadi"); return; }
  YUK_OLCEK = YUK_OLCEK * okunan / bilinenGram;
  yuk.set_scale(YUK_OLCEK);
  Serial.printf("# Yeni olcek katsayisi: %.3f\n", YUK_OLCEK);
}

void sdKayitDegistir() {
#if SD_ETKIN
  if (sdKayit) { sdDosya.close(); sdKayit = false; Serial.println("# SD kayit durdu"); return; }
  char ad[24];
  for (int i = 1; i < 1000; i++) { snprintf(ad, sizeof ad, "/olcum_%03d.csv", i); if (!SD.exists(ad)) break; }
  sdDosya = SD.open(ad, FILE_WRITE);
  if (!sdDosya) { Serial.println("# SD dosyasi acilamadi"); return; }
  sdDosya.println("zaman_ms,ivme1_g,ivme2_g,yuk_g");
  sdKayit = true;
  Serial.printf("# SD kayit basladi: %s\n", ad);
#endif
}

void setup() {
  Serial.begin(115200);
  Wire.begin(PIN_SDA, PIN_SCL, 400000);
  mpuBaslat(MPU_IC); mpuBaslat(MPU_UC);

  yuk.begin(PIN_HX_DT, PIN_HX_SCK);
  yuk.set_scale(YUK_OLCEK);
  delay(300);
  daraAl();
  sifirOfset();

#if SD_ETKIN
  if (!SD.begin(PIN_SD_CS)) Serial.println("# SD kart bulunamadi, SD kaydi kapali");
#endif

#if WIFI_ETKIN
  WiFi.softAP(AP_ADI, AP_SIFRE);
  ws.begin();
  Serial.printf("# Wi-Fi agi: %s  adres: ws://%s:81/\n", AP_ADI, WiFi.softAPIP().toString().c_str());
#endif
  Serial.println("zaman_ms,ivme1_g,ivme2_g,yuk_g");
}

void loop() {
  unsigned long simdi = millis();

  if (simdi - oncekiMs >= ORNEK_ARALIGI_MS) {
    oncekiMs += ORNEK_ARALIGI_MS;

    float aIc = mpuZ(MPU_IC) - ofsIc;
    float aUc = mpuZ(MPU_UC) - ofsUc;
    if (yuk.is_ready()) sonYuk = yuk.get_units(1);   // HX711 80 SPS modunda her döngüde hazır olur

    char satir[64];
    snprintf(satir, sizeof satir, "%lu,%.4f,%.4f,%.2f", simdi, aIc, aUc, sonYuk);
    Serial.println(satir);
#if SD_ETKIN
    if (sdKayit) sdDosya.println(satir);
#endif
#if WIFI_ETKIN
    wsTampon += satir; wsTampon += '\n';
#endif
  }

#if WIFI_ETKIN
  ws.loop();
  if (simdi - wsSonGonderim >= 100 && wsTampon.length()) {   // 10 paket/s
    ws.broadcastTXT(wsTampon);
    wsTampon = ""; wsSonGonderim = simdi;
  }
#endif

  if (Serial.available()) {
    char k = Serial.read();
    if (k == 'z') sifirOfset();
    else if (k == 't') daraAl();
    else if (k == 'k') olcekDogrula(100.0f);
    else if (k == 's') sdKayitDegistir();
  }
}
