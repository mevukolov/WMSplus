import os
VERSION = "2.11"
import re
import time
from pathlib import Path
from urllib.parse import urlsplit, parse_qs, urlencode
from playwright.sync_api import sync_playwright, Error

SITE = "https://reports.wbwh.tech/"
ROOT = Path(os.environ["LOCALAPPDATA"]) / "WMSplus" / "ReportsEdge"
PROFILE = ROOT / "EdgeProfile"
MARK = ROOT / "marker.txt"


import ctypes
import secrets
import json
import hashlib
import uuid
import urllib.request
from datetime import datetime, timezone

KEY = ROOT / "monitor.key"
QUEUE = ROOT / "outbox"
PUBLIC = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJncGhsbG16bWx3dXJmbmJhZ2hvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjI5NTQwNzIsImV4cCI6MjA3ODUzMDA3Mn0.a1_Wbtpbs9P-_UDqwjGqAIjvwK5WbT_M3B7g5BHtR2Q"
API = "https://bgphllmzmlwurfnbagho.supabase.co/rest/v1/rpc/report_ping"


def stamp():
    return datetime.now(timezone.utc).isoformat()


def save_json(path, data):
    tmp=path.with_suffix(".tmp"+uuid.uuid4().hex)
    tmp.write_text(json.dumps(data),encoding="utf-8")
    tmp.replace(path)


def fault(msg):
    try:
        QUEUE.mkdir(exist_ok=True)
        eid=str(uuid.uuid4())
        save_json(QUEUE/(str(time.time_ns())+"-"+eid+".json"),dict(id=eid,ts=stamp(),msg=msg[:350]))
    except OSError:
        pass


def update_state(status, slot=None):
    try:
        save_json(ROOT/"parser.json",dict(state=status,checked=stamp()))
        if slot:
            save_json(ROOT/"success.json",dict(upload=stamp(),slot=slot.isoformat()))
    except OSError:
        pass


def register(page):
    if not KEY.exists():
        KEY.write_text(secrets.token_hex(32),encoding="ascii")
    digest=hashlib.sha256(bytes.fromhex(KEY.read_text())).hexdigest()
    result=page.evaluate("args => window.registerReportsServer(...args)",[digest,os.environ.get("COMPUTERNAME","Reports Edge")])
    if not result:
        raise ValueError("Регистрация не подтверждена.")
    log("Сервер зарегистрирован. Включите мониторинг через пункт 11.")


def power():
    buf=(ctypes.c_ubyte*12)()
    return int(buf[0]) if ctypes.windll.kernel32.GetSystemPowerStatus(buf) else 255


def worker(step, job=None):
    if not KEY.exists():
        return None
    data = dict(p_key=KEY.read_text(), step=step, job=job)
    req = urllib.request.Request(API.replace("report_ping","report_worker"), json.dumps(data).encode(),
        headers={"apikey":PUBLIC,"Authorization":"Bearer "+PUBLIC,"Content-Type":"application/json"})
    try:
        with urllib.request.urlopen(req,timeout=10) as result:
            return json.load(result)
    except (OSError,ValueError) as exc:
        fault("Нет подтверждения команды: "+type(exc).__name__)
        return None


def dispatch():
    command=worker("dispatch")
    if command and command.get("action")=="update":
        try:
            install_release(command["bundle"],VERSION)
        except Exception as exc:
            fault("Обновление не установлено: "+type(exc).__name__)
            worker("failed",command["id"])
        else:
            worker("done",command["id"])
        return
    if not command or command.get("action") not in ("backfill","restart"):
        return
    def task(action):
        return subprocess.run([str(SYSTEM/"schtasks.exe"),action,"/TN",TASK],
            capture_output=True,timeout=15,check=True)
    try:
        if command["action"]=="restart":
            log("Запрошен перезапуск задачи выгрузки")
            try:
                task("/End")
            except subprocess.CalledProcessError:
                # The scheduled upload may already be idle.
                task("/Query")
            time.sleep(3)
        else:
            log("Запрошена сверка за 24 часа")
        task("/Run")
    except (OSError,subprocess.SubprocessError) as exc:
        fault("Не удалось запустить задание выгрузки. Проверьте пункт 7: "+type(exc).__name__)
        worker("failed",command["id"])


def send_heartbeat(body):
    payload = json.dumps(body).encode()
    headers = {"apikey":PUBLIC,"Authorization":"Bearer "+PUBLIC,"Content-Type":"application/json"}
    last = None
    for delay in (0, 3, 7):
        if delay:
            time.sleep(delay)
        try:
            if delay==7:
                # Independent Playwright HTTP client, without touching the Edge profile.
                with sync_playwright() as pw:
                    request=pw.request.new_context()
                    response=request.post(API,data=payload,headers=headers,timeout=10000,max_redirects=0)
                    if not response.ok or response.json() is not True:
                        raise ValueError("HTTP "+str(response.status))
            else:
                req=urllib.request.Request(API,payload,headers=headers)
                with urllib.request.urlopen(req,timeout=9) as result:
                    if json.load(result) is not True:
                        raise ValueError("registration")
            return
        except (OSError,ValueError,Error) as exc:
            last=exc
    raise last


def monitor():
    if not KEY.exists():
        return 1
    try:
        ac=power()
        stats=dict(ac=ac,control=1,version=VERSION,updater=1)
        for name in ("parser","success","speed"):
            path=ROOT/(name+".json")
            if path.exists():
                stats.update(json.loads(path.read_text()))
        if ac==0 and not (ROOT/"on-battery").exists():
            fault("Windows сообщает о переходе на батарею")
            (ROOT/"on-battery").touch()
        elif ac==1:
            (ROOT/"on-battery").unlink(missing_ok=True)
        files=sorted(QUEUE.glob("*.json"))[:100]
        body=dict(p_key=KEY.read_text(),p_stats=stats,p_errors=[json.loads(f.read_text()) for f in files])
        send_heartbeat(body)
        for f in files:
            f.unlink(missing_ok=True)
        (ROOT/"connection-error").unlink(missing_ok=True)
        dispatch()
        if time.time()-stats.get("sample",0)>900:
            try:
                begin=time.monotonic()
                with urllib.request.urlopen("https://wmsplus.github.io/vendor/xlsx-0.20.3.full.min.js",timeout=8) as response:
                    size=len(response.read(1200000))
                if size>800000:
                    speed=dict(speed=round(size*8/1e6/(time.monotonic()-begin),2),measured=stamp(),sample=time.time())
                    save_json(ROOT/"speed.json",speed)
                    stats.update(speed)
            except OSError:
                pass
        return 0
    except Exception as exc:
        if not (ROOT/"connection-error").exists():
            reason=getattr(exc,"reason",exc)
            fault("Ошибка связи мониторинга: "+type(reason).__name__+" · "+str(getattr(reason,"errno",None) or getattr(exc,"code",None) or "нет кода"))
            (ROOT/"connection-error").touch()
        return 1


def on_site(url):
    u = urlsplit(url)
    return u.scheme == "https" and u.netloc.lower() in ("reports.wbwh.tech", "reports.wbwh.tech:443")


def visible(page, marker):
    if not on_site(page.url):
        return False
    text = page.locator("body").inner_text(timeout=2000)
    return marker.casefold() in " ".join(text.split()).casefold()


def launch(edge, hidden):
    return edge.launch_persistent_context(
        str(PROFILE), channel="msedge", headless=hidden,
        chromium_sandbox=True, accept_downloads=True, timezone_id="Europe/Moscow", viewport={"width": 1366, "height": 850},
        timeout=45000)


def open_site(ctx):
    page = ctx.new_page()
    page.goto(SITE, wait_until="domcontentloaded", timeout=60000)
    return page


def login(edge):
    ctx = launch(edge, False)
    try:
        page = open_site(ctx)
        page.bring_to_front()
        print("\nВойдите на сайте через СМС. Оставьте Edge открытым и вернитесь сюда.")
        print("Выберите фразу из меню отчётов, которая видна сразу после входа.")
        print("Не вводите сюда код СМС, пароль, телефон или персональные данные.")
        while True:
            marker = " ".join(input("Фраза (Enter — отмена): ").split())
            if not marker:
                return False
            if len(marker) < 4 or len(marker) > 100 or not re.search("[А-Яа-яЁёA-Za-z]", marker):
                print("Укажите текст длиной 4–100 символов.")
                continue
            if not any(visible(p, marker) for p in ctx.pages):
                print("Фраза не видна на reports.wbwh.tech. Проверьте вход и текст.")
                continue
            MARK.write_text(marker, encoding="utf-8")
            print("Фраза найдена. Закрываю отдельный профиль Edge…")
            return True
    finally:
        ctx.close()


def check(edge):
    if not MARK.exists():
        print("Сначала выполните вход через пункт 1.")
        return
    marker = MARK.read_text(encoding="utf-8").strip()
    if not marker:
        return
    print("\nЗапускаю Edge без окна. Проверка может занять до минуты…")
    ctx = launch(edge, True)
    try:
        page = open_site(ctx)
        until = time.monotonic() + 45
        consecutive = 0
        while time.monotonic() < until:
            try:
                consecutive = consecutive + 1 if visible(page, marker) else 0
            except Error:
                consecutive = 0
            if consecutive >= 3:
                try:
                    page.goto(UPLOAD,wait_until="domcontentloaded",timeout=20000)
                    page.locator("#hub-file").wait_for(timeout=10000)
                    signal_login(page,False)
                except Error:
                    log("Не удалось снять уведомление. Проверьте вход в Дисплей-Хаб.")
                print("OK — после перезапуска Edge видна выбранная фраза. Повторный ввод СМС не потребовался.")
                return
            page.wait_for_timeout(1000)
        if not on_site(page.url):
            print("Сайт перенаправил на другой домен. Возможно, снова требуется вход.")
        else:
            print("Вход не подтверждён. Фраза не найдена. Проверьте выбранный текст и доступ к сайту.")
        if input("Открыть локальный снимок для проверки? (1 — да, Enter — нет): ").strip() == "1":
            path = ROOT / "last-check.png"
            page.screenshot(path=str(path), timeout=10000)
            print("Снимок может содержать рабочие данные. Файл:", path)
            os.startfile(str(path))
    finally:
        ctx.close()


from datetime import datetime, timedelta, timezone
from zipfile import is_zipfile

MSK = timezone(timedelta(hours=3))
REPORT = SITE + "reports/sorting-in-sc-by-hours-contour-v2"
UPLOAD = "https://wmsplus.github.io/display-hub-upload.html"
WAREHOUSE = "СЦ Нижний Новгород Ларина"
OFFICE_ID = "50144199"
OFFICE_LABEL = f"{WAREHOUSE} (ID: {OFFICE_ID})"


def log(text):
    if text.startswith(("Ошибка","Не загружен","Проверьте сеть","Нужно проверить","Не удалось","Недоступен")):
        fault(text)
        update_state("Ошибка")
    line = datetime.now(MSK).strftime("%d.%m %H:%M:%S ") + text
    print(line, flush=True)
    with (ROOT / "reports.log").open("a", encoding="utf-8") as f:
        print(line, file=f)


def hub_login(edge):
    ctx = launch(edge, False)
    try:
        p = ctx.new_page()
        p.goto(UPLOAD, wait_until="domcontentloaded")
        input("Войдите в Дисплей-Хаб в Edge. Когда появится выбор XLSX, нажмите Enter здесь. ")
        p.locator("#hub-file").wait_for(timeout=15000)
        log("Доступ к загрузчику подтверждён.")
        register(p)
    finally:
        ctx.close()


def detail_url(target):
    params = {"pb": target.date().isoformat(), "dt_hour": target.hour,
              "param_id": 1, "is_pm": "true"}
    return f"{REPORT}/{OFFICE_ID}?" + urlencode(params)


def matches_detail(url, expected):
    actual, wanted = urlsplit(url), urlsplit(expected)
    params = parse_qs(actual.query, keep_blank_values=True)
    return (on_site(url) and actual.path.rstrip("/") == wanted.path and
            all(params.get(k) == v for k, v in parse_qs(wanted.query).items()))


class LoginRequired(ValueError):
    pass


def download(ctx, target):
    update_state("Загрузка отчёта")
    detail = ctx.new_page()
    url = detail_url(target)
    log("Открываю детализацию " + OFFICE_LABEL + target.strftime(" за %d.%m.%Y %H:00 МСК"))
    detail.goto(url, wait_until="domcontentloaded", timeout=60000)
    detail.wait_for_timeout(2000)
    table = "app-details-table-contour-v2 table[mat-table]"
    if not matches_detail(detail.url, url):
        raise LoginRequired("Ссылка изменилась. Проверьте авторизацию через пункт 2.")
    stamp = detail.locator(table + " tbody td.cdk-column-dt_last_action").first
    try:
        stamp.wait_for(state="visible",timeout=30000)
    except Error:
        if not matches_detail(detail.url,url) or detail.locator('input[type=tel]:visible, input[autocomplete=one-time-code]:visible').count():
            raise LoginRequired("Требуется вход в WB.")
        raise
    if not stamp.inner_text().strip().startswith(target.strftime("%d.%m.%Y %H:")):
        raise ValueError("Время ПП в детализации не совпадает с запрошенным часом.")
    if not matches_detail(detail.url, url):
        raise ValueError("Изменился склад или параметры детализации. Экспорт отменён.")
    export = detail.locator('button[mattooltip="Экспорт в Excel"]').filter(
        has=detail.locator("mat-icon",has_text=re.compile(r"^\s*file_download\s*$")))
    log("Нажимаю «Экспорт в Excel».")
    with detail.expect_download(timeout=90000) as event:
        export.click(timeout=30000)
    folder=ROOT / "Downloads"
    folder.mkdir(exist_ok=True)
    path=folder / target.strftime("sorting-%Y%m%d-%H.xlsx")
    event.value.save_as(str(path))
    if not is_zipfile(path):
        raise ValueError("Получен файл другого формата.")
    log("Файл сохранён: " + path.name)
    return path


def upload(ctx,path,target):
    log("Проверяю предварительный просмотр в Дисплей-Хабе.")
    p=ctx.new_page()
    p.goto(UPLOAD,wait_until="domcontentloaded",timeout=60000)
    field=p.locator("#hub-file")
    field.wait_for(timeout=25000)
    field.set_input_files(str(path))
    p.wait_for_function("() => !document.querySelector('#hub-save').disabled || document.querySelector('#hub-message.error')",timeout=45000)
    rows=p.locator("#hub-preview li").all_inner_texts()
    prefix=target.strftime("%d.%m.%Y · %H:00–%H:59 МСК")
    if len(rows)!=1 or not rows[0].startswith(prefix):
        raise ValueError("Не совпадает час, несколько часов или ошибка разбора XLSX. Запись отменена.")
    log(rows[0])
    p.locator("#hub-save").click()
    p.wait_for_function("() => document.querySelector('#hub-message').textContent.startsWith('Сохранено часов: 1.') || document.querySelector('#hub-message.error')",timeout=90000)
    if not p.locator("#hub-message").inner_text().startswith("Сохранено часов: 1."):
        raise ValueError("Дисплей-Хаб не подтвердил сохранение.")
    update_state("Выгружено",target)
    log("OK — час сохранён в Дисплей-Хабе.")


def run_once(edge,target,visible_mode=False):
    ctx=None
    try:
        ctx=launch(edge,not visible_mode)
        ctx.set_default_timeout(20000)
        path=download(ctx,target)
        upload(ctx,path,target)
        signal_login(ctx.pages[-1],False)
        return True
    except (Error,ValueError,OSError) as exc:
        log("Ошибка: "+(str(exc) if isinstance(exc,ValueError) else str(exc).splitlines()[0][:130].split('https:')[0]))
        if ctx and ctx.pages:
            try:
                ctx.pages[-1].screenshot(path=str(ROOT/"last-error.png"),timeout=5000)
                log("Снимок ошибки: "+str(ROOT/"last-error.png"))
            except Error:
                pass
        return False
    finally:
        if ctx:
            ctx.close()


def previous(now):
    return now.replace(minute=0,second=0,microsecond=0)-timedelta(hours=1)


def missing_slots(cells, now):
    slots = [previous(now)-timedelta(hours=i) for i in range(24)]
    expected = {dt.strftime("%d.%m %H:00") for dt in slots}
    states = {name: state for name,state in cells}
    if len(cells)!=24 or set(states)!=expected or not set(states.values()) <= {"present","missing"}:
        raise ValueError("Неполная сетка часов или расходятся часы ПК и сервера.")
    return [dt for dt in slots if states[dt.strftime("%d.%m %H:00")]=="missing"]


def coverage(page):
    page.goto(UPLOAD,wait_until="domcontentloaded",timeout=45000)
    page.wait_for_function("() => document.querySelectorAll('#coverage-grid > div').length === 24",timeout=30000)
    cells=page.locator("#coverage-grid > div").evaluate_all(
        "rows => rows.map(r => [r.title.split(' · ')[0], r.className])")
    return missing_slots(cells,datetime.now(MSK))


def signal_login(page, needed):
    try:
        if not page.evaluate("needed => window.reportLoginStatus(needed)",needed):
            log("Не удалось обновить статус авторизации.")
    except Error:
        log("Недоступен сервис статуса авторизации.")


def recover(edge):
    update_state("Сверка")
    started=time.monotonic()
    ctx=launch(edge,True)
    try:
        ctx.set_default_timeout(20000)
        page=ctx.new_page()
        todo=coverage(page)
        log("Пропусков за 24 часа: "+str(len(todo)))
        failed=False
        # Rotate older gaps so a slow or empty report cannot starve the rest.
        if len(todo)>2:
            offset=int(time.time()//300)%(len(todo)-1)
            todo=todo[:1]+todo[1+offset:]+todo[1:1+offset]
        for target in todo:
            if time.monotonic()-started>420:
                log("Оставшиеся часы проверю при следующем запуске.")
                return False
            try:
                path=download(ctx,target)
                if target not in coverage(page):
                    continue
                upload(ctx,path,target)
                signal_login(page,False)
            except LoginRequired:
                log("Нужно проверить вход в WB. Пункт 1.")
                signal_login(page,True)
                return False
            except (Error,ValueError,OSError) as exc:
                log("Не загружен "+target.strftime("%d.%m %H:00")+" · "+(str(exc) if isinstance(exc,ValueError) else type(exc).__name__))
                failed=True
            finally:
                for tab in ctx.pages:
                    if tab!=page:
                        tab.close()
        update_state("Есть ошибки" if failed else "Проверка завершена")
        return not failed
    finally:
        ctx.close()


def hourly(edge):
    log("Сверка при запуске и каждые 5 минут с HH:01 МСК. Остановка — Ctrl+C.")
    last=None
    while True:
        now=datetime.now(MSK)
        slot=int((now.timestamp()-60)//300)
        if slot!=last:
            last=slot
            try:
                recover(edge)
            except (Error,ValueError,OSError) as exc:
                log("Проверьте сеть и вход в Дисплей-Хаб (3). "+type(exc).__name__)
        time.sleep(10)


import subprocess
import sys
import tempfile
from xml.sax.saxutils import escape

TASK = "WMSplus-ReportsEdge-" + os.environ.get("USERNAME","user")
SYSTEM = Path(os.environ["SystemRoot"]) / "System32"



def task_xml(user, monitoring=False):
    xml = f"""<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
<Triggers><CalendarTrigger>
<Repetition><Interval>PT5M</Interval><Duration>P1D</Duration><StopAtDurationEnd>false</StopAtDurationEnd></Repetition>
<StartBoundary>2020-01-01T00:01:00</StartBoundary>
<ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay>
</CalendarTrigger></Triggers>
<Principals><Principal id="worker"><UserId>{escape(user)}</UserId><LogonType>Password</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
<Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
<StartWhenAvailable>true</StartWhenAvailable><ExecutionTimeLimit>PT12M</ExecutionTimeLimit></Settings>
<Actions Context="worker"><Exec><Command>{escape(sys.executable)}</Command>
<Arguments>-X utf8 -B "{escape(str(Path(__file__).resolve()))}" --scheduled</Arguments>
<WorkingDirectory>{escape(str(Path(__file__).resolve().parent))}</WorkingDirectory></Exec></Actions>
</Task>"""
    return xml.replace("PT5M","PT1M").replace("--scheduled","--monitor").replace("PT12M","PT2M") if monitoring else xml


def schedule_menu(choice):
    monitoring=choice in ("11","12","13")
    name=TASK+("-Monitor" if monitoring else "")
    if choice=="11" and not KEY.exists():
        print("Сначала выполните пункт 3.")
        return
    def task(action,*extra):
        return subprocess.run([str(SYSTEM / "schtasks.exe"),action,"/TN",name,*extra]).returncode
    if choice in ("8","12"):
        task("/Query","/V","/FO","LIST")
        print("Журнал:", ROOT / "reports.log")
    elif choice in ("9","13"):
        task("/Delete")
    else:
        user = subprocess.check_output([str(SYSTEM / "whoami.exe")]).decode("oem").strip()
        print("Задача будет запускаться от",user)
        print("Введите пароль этой учётной записи в запросе Windows. PIN не подходит.")
        with tempfile.TemporaryDirectory() as folder:
            xml = Path(folder) / "task.xml"
            xml.write_text(task_xml(user,monitoring), encoding="utf-16")
            result = task("/Create","/XML",str(xml),"/RU",user,"/RP","*","/F")
        if result:
            print("Не удалось зарегистрировать задачу. Проверьте права и пароль.")
        elif not task("/Run"):
            print("Запуск запрошен. Проверьте результат через пункт 8 или 12 и журнал.")


def scheduled():
    ROOT.mkdir(parents=True,exist_ok=True)
    job=worker("start")
    ok=False
    try:
        with sync_playwright() as pw:
            ok=recover(pw.chromium)
        return 0 if ok else 1
    except Exception as exc:
        log("Ошибка фонового запуска: " + type(exc).__name__)
    finally:
        if job:
            worker("done" if ok else "failed", job["id"])
    return 1


def main():
    ROOT.mkdir(parents=True, exist_ok=True)
    print("WMS+   |   Выгрузка сортировки · Edge v" + VERSION + "   |   " + SITE)
    with sync_playwright() as pw:
        while True:
            print("\n1  Вход через СМС и проверка после перезапуска Edge")
            print("2  Проверить сохранённую сессию без окна Edge")
            print("3  Войти в Дисплей-Хаб")
            print("4  Скачать и загрузить прошлый час с окном Edge")
            print("5  Скачать и загрузить прошлый час без окна")
            print("6  Автоматически каждый час в HH:01 МСК")
            print("7  Включить или обновить автозапуск без входа в Windows")
            print("8  Проверить задание и путь к журналу")
            print("9  Удалить задание автозапуска")
            print("10  Проверить и догрузить пропуски за 24 часа")
            print("11 Включить мониторинг ПК (каждую минуту)")
            print("12 Статус мониторинга")
            print("13 Отключить мониторинг")
            print("0  Выход")
            choice = input("> ").strip()
            try:
                if choice == "0":
                    return
                if choice in ("7","8","9","11","12","13"):
                    schedule_menu(choice)
                elif choice == "3":
                    hub_login(pw.chromium)
                elif choice in ("4","5"):
                    run_once(pw.chromium,previous(datetime.now(MSK)),choice=="4")
                elif choice == "10":
                    recover(pw.chromium)
                elif choice == "6":
                    hourly(pw.chromium)
                elif choice == "1" and login(pw.chromium):
                    time.sleep(2)
                    check(pw.chromium)
                elif choice == "2":
                    check(pw.chromium)
            except (Error,ValueError) as exc:
                print("Проверка прервана. Проверьте наличие Edge, соединение и закройте другие копии утилиты.")
                log("Ошибка: "+(str(exc) if isinstance(exc,ValueError) else str(exc).split(":")[0][:65]))
            except OSError:
                log("Ошибка доступа к локальным файлам профиля или снимку.")


if __name__ == "__main__":
    if sys.argv[1:2]==["--check"]:
        if sys.argv[2]!=VERSION or not all(callable(f) for f in (monitor,scheduled,dispatch,recover)):
            sys.exit(1)
        with sync_playwright() as pw:
            if pw.chromium.name!="chromium":
                sys.exit(1)
        sys.exit(0)
    if sys.argv[1:] == ["--monitor"]:
        sys.exit(monitor())
    if sys.argv[1:] == ["--scheduled"]:
        sys.exit(scheduled())
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        pass
