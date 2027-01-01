# ใช้ Linux กับ browser บน Cloudbox ไม่ใช้ Android

2026-12-30

Cloudbox รัน Linux กับ browser หนึ่งตัว ไม่รัน Android

เหตุผลคือเฟส 1 มีแค่ YouTube และเว็บไซต์ ของพวกนี้ไม่ต้องใช้ Android ถ้าจะรัน Android ใน container ต้องพิสูจน์ก่อนหลายเรื่อง คือ Google Play, GPU, การจับภาพหน้าจอ และการจับเสียง

ผลที่ยอมรับ: โค้ดฝั่งส่งภาพของ WebMirror A10 เป็นของ Android จึงเอามาใช้ซ้ำไม่ได้ ฝั่งส่งต้องเขียนใหม่ ที่ดัดมาใช้ได้มีแค่หน้าเว็บ player Cloudbox จะไม่มี LINE และไม่มีแอป Android อื่น

จะกลับมาทบทวนเมื่อมีแอป Android ที่จำเป็นต้องใช้จริง
