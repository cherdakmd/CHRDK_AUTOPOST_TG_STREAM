-- =============================================================================
-- CHRDK Autopost — Скрипт автозапуска сервера вместе с OBS Studio
-- Как подключить (1 раз):
--   1. В OBS откройте: Сервис -> Скрипты (Tools -> Scripts)
--   2. Нажмите [+] и выберите этот файл: obs-autostart-chrdk.lua
--   3. Скопируйте готовый URL из поля ниже в:
--      Док-панели -> Пользовательские док-панели браузера...
-- =============================================================================

obs = obslua

local auto_start_enabled = true
local auto_stop_enabled = false

local function is_windows()
  return package.config:sub(1, 1) == "\\"
end

local function get_project_dir()
  local raw = script_path()
  return raw
end

local function get_loader_file_url()
  local dir = get_project_dir():gsub("\\", "/")
  if not dir:match("/$") then
    dir = dir .. "/"
  end
  local full = dir .. "obs-dock-loader.html"
  -- Encode spaces for valid file:/// URL in OBS Browser Dock
  local encoded = full:gsub(" ", "%%20")
  if encoded:match("^%a:/") then
    return "file:///" .. encoded
  else
    return "file://" .. encoded
  end
end

-- Тихий неблокирующий запуск VBS на Windows через Win32 ShellExecuteW (поддерживает кириллицу и пробелы в путях)
local function run_vbs_silent_windows(vbs_filename)
  local dir_slash = get_project_dir()
  local dir_win = dir_slash:gsub("/", "\\"):gsub("\\+$", "")
  local vbs_path = dir_win .. "\\" .. vbs_filename

  local ok_ffi = pcall(function()
    local ffi = require("ffi")
    pcall(function()
      ffi.cdef[[
        int MultiByteToWideChar(unsigned int CodePage, unsigned long dwFlags, const char* lpMultiByteStr, int cbMultiByte, wchar_t* lpWideCharStr, int cchWideChar);
        void* ShellExecuteW(void* hwnd, const wchar_t* lpOperation, const wchar_t* lpFile, const wchar_t* lpParameters, const wchar_t* lpDirectory, int nShowCmd);
      ]]
    end)

    local kernel32 = ffi.load("kernel32")
    local shell32 = ffi.load("shell32")

    local function to_wide(str)
      if not str then return nil end
      local needed = kernel32.MultiByteToWideChar(65001, 0, str, -1, nil, 0)
      if needed <= 0 then return nil end
      local buf = ffi.new("wchar_t[?]", needed)
      kernel32.MultiByteToWideChar(65001, 0, str, -1, buf, needed)
      return buf
    end

    local quoted_vbs = '"' .. vbs_path .. '"'
    -- 0 = SW_HIDE (полностью скрытый запуск без мигания консоли и без фриза OBS)
    shell32.ShellExecuteW(
      nil,
      to_wide("open"),
      to_wide("wscript.exe"),
      to_wide(quoted_vbs),
      to_wide(dir_win),
      0
    )
  end)

  if not ok_ffi then
    os.execute('start "" wscript.exe "' .. vbs_path .. '"')
  end
end

local function start_chrdk_server()
  if is_windows() then
    run_vbs_silent_windows("start-windows-hidden.vbs")
    obs.script_log(obs.LOG_INFO, "[CHRDK Autopost] Отправлена команда тихого запуска сервера (порт 3737).")
  else
    local sh_path = get_project_dir() .. "start.sh"
    os.execute('nohup "' .. sh_path .. '" >/dev/null 2>&1 &')
    obs.script_log(obs.LOG_INFO, "[CHRDK Autopost] Запущен start.sh в фоне.")
  end
end

local function stop_chrdk_server()
  if is_windows() then
    run_vbs_silent_windows("stop-windows-hidden.vbs")
    obs.script_log(obs.LOG_INFO, "[CHRDK Autopost] Отправлена команда остановки сервера.")
  else
    os.execute("pkill -f 'tsx src/index.ts' >/dev/null 2>&1 &")
  end
end

function script_description()
  return [[
<h3>🔴 CHRDK Autopost — Автозапуск вместе с OBS</h3>
<p>Этот скрипт автоматически поднимает локальный сервер док-панели в скрытом режиме каждый раз, когда вы открываете <b>OBS Studio</b> (никакие чёрные окна консоли не мешают).</p>
<p>Скопируйте ссылку из поля <b>«URL для Док-панели»</b> ниже и вставьте её в меню:<br/>
<b>Док-панели → Пользовательские док-панели браузера...</b></p>
]]
end

function script_defaults(settings)
  obs.obs_data_set_default_bool(settings, "auto_start", true)
  obs.obs_data_set_default_bool(settings, "auto_stop", false)
  obs.obs_data_set_default_string(settings, "dock_url_hint", get_loader_file_url())
end

local function on_manual_start_clicked(_props, _prop)
  start_chrdk_server()
  return false
end

local function on_manual_stop_clicked(_props, _prop)
  stop_chrdk_server()
  return false
end

function script_properties()
  local props = obs.obs_properties_create()

  obs.obs_properties_add_bool(
    props,
    "auto_start",
    "Автоматически запускать сервер при открытии OBS"
  )

  obs.obs_properties_add_bool(
    props,
    "auto_stop",
    "Выключать сервер сразу при закрытии OBS"
  )

  local url_prop = obs.obs_properties_add_text(
    props,
    "dock_url_hint",
    "URL для Док-панели (скопируйте):",
    obs.OBS_TEXT_DEFAULT
  )
  obs.obs_property_set_long_description(
    url_prop,
    "Умная страница-загрузчик: подождёт ~1 сек пока сервер проснётся при старте OBS и сразу откроет панель."
  )

  obs.obs_properties_add_button(
    props,
    "btn_start_now",
    "▶ Запустить / проверить сервер сейчас",
    on_manual_start_clicked
  )

  obs.obs_properties_add_button(
    props,
    "btn_stop_now",
    "■ Остановить фоновый сервер",
    on_manual_stop_clicked
  )

  return props
end

function script_update(settings)
  auto_start_enabled = obs.obs_data_get_bool(settings, "auto_start")
  auto_stop_enabled = obs.obs_data_get_bool(settings, "auto_stop")
  -- Всегда обновляем актуальный путь к obs-dock-loader.html
  obs.obs_data_set_string(settings, "dock_url_hint", get_loader_file_url())
end

function script_load(settings)
  auto_start_enabled = obs.obs_data_get_bool(settings, "auto_start")
  auto_stop_enabled = obs.obs_data_get_bool(settings, "auto_stop")
  obs.obs_data_set_string(settings, "dock_url_hint", get_loader_file_url())

  if auto_start_enabled then
    start_chrdk_server()
  end
end

function script_unload()
  if auto_stop_enabled then
    stop_chrdk_server()
  end
end
