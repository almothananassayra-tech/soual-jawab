# سؤال جواب

لعبة أسئلة عربية لفريقين أو ثلاثة. موقع ثابت بلا خادم ولا بناء: `index.html` ومجلد `media`.

## النشر
- **Render**: New > Static Site، اختاروا المستودع. Publish directory: `.` ولا يوجد Build command. ملف `render.yaml` جاهز.
- **Railway**: New Project > Deploy from GitHub repo. ملف `Staticfile` يعرّفه كموقع ثابت.
- للتجربة محليًا: `python3 -m http.server 8080`
