// Module d'intégration : place la fenêtre d'un émulateur DANS / SUR la fenêtre d'Emuglob (Win32).
// Protocole texte (une commande par ligne sur stdin, événements sur stdout) :
//   embed <pid> <hwndParent> <x> <y> <w> <h> <timeoutMs> [child|overlay]   move <x> <y> <w> <h>   focus   close   release   quit
//   (embed cache aussi, dès sa création, toute fenêtre du processus hors de l'écran jusqu'à l'intégration)
//   menu hide|show   (plein écran du jeu : retire / remet le menu natif de l'émulateur)
//   lkey <vk>   (touche « disposition des écrans » captée comme F11 ; 0 = aucune)   layout ralib|menu <idV>,<idH>|key <vk>[+<vk>…] → layout ok <tb|lr|key> ou layout fail <raison>
//   vol <pid> <0-100 ou -1> <muet 0|1|-1>   (volume de l'émulateur dans le mélangeur de Windows ; -1 = ne pas changer) → vol <niveau> <muet> <sessions>
// (x y w h = zone cliente d'Emuglob, en pixels physiques)
// Événements : ready | found <hwnd> | parent <info> | embedded <hwnd> | error <message> | closed | key f11 | key layout
//   (key f11 : F11 pressée pendant que l'émulateur intégré ou Emuglob est au premier plan ; la touche n'est pas transmise à l'émulateur)
// Deux modes :
//   child   : la fenêtre devient une VRAIE fenêtre enfant (SetParent) du moteur de rendu d'Emuglob. Peut rester noire avec OpenGL / Vulkan / DirectX.
//   overlay : la fenêtre reste une fenêtre de premier niveau, sans bordure, POSSÉDÉE par Emuglob, collée sur la zone de jeu et suivie 12 fois par seconde.
//             La vidéo n'est pas touchée (compatible avec tout) et le menu natif de l'émulateur est conservé.
//             Suivi rapide (≈ 2 ms) tant qu'Emuglob bouge, lent (40 ms) au repos ; déplacements postés en asynchrone pour ne jamais attendre l'émulateur.
// Écrit en C# 5 : il est compilé sur le PC de l'utilisateur avec le csc.exe fourni par Windows (.NET Framework 4).
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public static class EmbedHelper
{
    const int GWL_STYLE = -16;
    const int GWL_EXSTYLE = -20;
    const int GWLP_HWNDPARENT = -8;
    const uint WS_POPUP = 0x80000000;
    const uint WS_CHILD = 0x40000000;
    const uint WS_VISIBLE = 0x10000000;
    const uint WS_CLIPSIBLINGS = 0x04000000;
    const uint WS_CLIPCHILDREN = 0x02000000;
    const uint WS_CAPTION = 0x00C00000;
    const uint WS_SYSMENU = 0x00080000;
    const uint WS_THICKFRAME = 0x00040000;
    const uint WS_MINIMIZEBOX = 0x00020000;
    const uint WS_MAXIMIZEBOX = 0x00010000;
    const uint WS_OVERLAPPEDWINDOW = 0x00CF0000;
    const uint WS_EX_DLGMODALFRAME = 0x00000001;
    const uint WS_EX_TOOLWINDOW = 0x00000080;
    const uint WS_EX_WINDOWEDGE = 0x00000100;
    const uint WS_EX_CLIENTEDGE = 0x00000200;
    const uint WS_EX_STATICEDGE = 0x00020000;
    const uint WS_EX_APPWINDOW = 0x00040000;
    const uint SWP_NOSIZE = 0x0001;
    const uint SWP_NOZORDER = 0x0004;
    const uint SWP_NOACTIVATE = 0x0010;
    const uint SWP_FRAMECHANGED = 0x0020;
    const uint SWP_SHOWWINDOW = 0x0040;
    const uint SWP_ASYNCWINDOWPOS = 0x4000;
    const uint WM_CLOSE = 0x0010;
    const uint RDW_INVALIDATE = 0x0001;
    const uint RDW_FRAME = 0x0400;
    const uint RDW_ALLCHILDREN = 0x0080;
    const uint RDW_UPDATENOW = 0x0100;
    const int SW_HIDE = 0;
    const int SW_SHOWNORMAL = 1;
    const int SW_SHOWNOACTIVATE = 4;

    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    struct POINT { public int X, Y; }

    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetParent(IntPtr child, IntPtr parent);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr hwnd);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int index);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetWindowLongPtr(IntPtr hwnd, int index, IntPtr value);
    [DllImport("user32.dll", SetLastError = true)] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int cmd);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool SetMenu(IntPtr hwnd, IntPtr menu);
    [DllImport("user32.dll")] static extern IntPtr SetFocus(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool attach);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd, ref POINT pt);
    [DllImport("user32.dll")] static extern bool RedrawWindow(IntPtr hwnd, IntPtr rect, IntPtr rgn, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    delegate void WinEventProc(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint evMin, uint evMax, IntPtr mod, WinEventProc proc, uint pid, uint tid, uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [StructLayout(LayoutKind.Sequential)]
    struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }
    [DllImport("user32.dll")] static extern int GetMessage(out MSG msg, IntPtr hwnd, uint min, uint max);
    [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG msg);
    [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG msg);
    [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);
    [DllImport("user32.dll")] static extern IntPtr GetMenu(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool DrawMenuBar(IntPtr hwnd);
    [StructLayout(LayoutKind.Sequential)]
    struct KBDLLHOOKSTRUCT { public uint vkCode, scanCode, flags, time; public IntPtr extra; }
    delegate IntPtr KeyProc(int code, IntPtr wParam, ref KBDLLHOOKSTRUCT k);
    [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, KeyProc proc, IntPtr mod, uint tid);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wParam, ref KBDLLHOOKSTRUCT k);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);

    static readonly object gate = new object();
    static IntPtr embedded = IntPtr.Zero;   // fenêtre de l'émulateur
    static IntPtr topWin = IntPtr.Zero;     // fenêtre principale d'Emuglob
    static string curMode = "child";
    static bool parked = false;             // fenêtre cachée le temps d'un panneau d'Emuglob par-dessus le jeu (contrôles)
    static bool streamMode = false;
    static IntPtr savedMenu = IntPtr.Zero;  // menu natif retiré pendant le plein écran du jeu (remis ensuite)
    static KeyProc keyProc;                 // gardé en champ (ramasse-miettes)
    static bool f11Down = false;
    static int layoutVk = 0;                // touche « disposition des écrans » (DS / 3DS), 0 = aucune
    static bool layoutDown = false;
    static int dlgPid = 0;                  // réglages du core ouverts par Emuglob : la fenêtre est envoyée hors de l'écran
    static bool lastHoriz = false;          // DeSmuME sans menu lisible : dernier état connu
    static int rx, ry, rw, rh;              // zone de jeu (pixels physiques, relative à la zone cliente d'Emuglob)

    // ---------- masquage : les fenêtres de l'émulateur sont envoyées hors de l'écran dès leur création, jusqu'à l'intégration ----------
    const int OFF = -32000;
    static WinEventProc hideProc;           // gardé en champ : sinon le ramasse-miettes libère le délégué utilisé par Windows
    static int hidePid;                     // processus surveillé (0 = rien)
    static string hideName;                 // ou un processus du même nom (lanceurs qui se relancent)
    static DateTime hideSince;
    static System.Collections.Generic.Dictionary<IntPtr, RECT> hidden = new System.Collections.Generic.Dictionary<IntPtr, RECT>();

    static void StartHider()
    {
        Thread t = new Thread(delegate ()
        {
            hideProc = new WinEventProc(OnWinEvent);
            // 0x8000 CREATE … 0x800B LOCATIONCHANGE (dont SHOW 0x8002) ; hors contexte (0), on ignore nos propres événements (2)
            SetWinEventHook(0x8000, 0x800B, IntPtr.Zero, hideProc, 0, 0, 0x0002);
            // retour sur Emuglob (Alt+Tab, barre des tâches) : le clavier / la manette sont rendus au jeu sans clic
            fgProc = new WinEventProc(OnForeground);
            SetWinEventHook(0x0003, 0x0003, IntPtr.Zero, fgProc, 0, 0, 0x0002);   // EVENT_SYSTEM_FOREGROUND
            // F11 : le clavier va à l'émulateur, Emuglob ne la verrait jamais ; crochet clavier limité au jeu intégré et à Emuglob
            keyProc = new KeyProc(OnKey);
            SetWindowsHookEx(13, keyProc, GetModuleHandle(null), 0);   // WH_KEYBOARD_LL
            MSG msg;
            while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) { TranslateMessage(ref msg); DispatchMessage(ref msg); }
        });
        t.IsBackground = true;
        t.Start();
    }

    static WinEventProc fgProc;             // gardé en champ (ramasse-miettes)
    static IntPtr lastFg = IntPtr.Zero;     // fenêtre au premier plan juste avant

    // Emuglob revient au premier plan depuis une AUTRE application : le focus est rendu à l'émulateur intégré.
    // Un clic sur Emuglob depuis le jeu (même processus que le jeu ou qu'Emuglob) ne déclenche rien.
    static void OnForeground(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time)
    {
        if (hwnd == IntPtr.Zero) return;
        IntPtr prev = lastFg;
        lastFg = hwnd;
        IntPtr emb, top; bool off;
        lock (gate) { emb = embedded; top = topWin; off = parked; }
        if (emb == IntPtr.Zero || top == IntPtr.Zero || off || !IsWindow(emb)) return;
        bool toUs = hwnd == top || SameProcess(hwnd, top);
        bool fromUs = prev != IntPtr.Zero && (prev == top || prev == emb || SameProcess(prev, top) || SameProcess(prev, emb));
        if (!toUs || fromUs) return;
        Thread t = new Thread(delegate ()
        {
            Thread.Sleep(80);   // Chromium finit d'abord sa propre activation (il prend le focus pour lui)
            bool still;
            lock (gate) { still = embedded == emb && !parked; }
            IntPtr fg = GetForegroundWindow();
            if (still && (fg == top || SameProcess(fg, top))) Focus();
        });
        t.IsBackground = true;
        t.Start();
    }

    static IntPtr OnKey(int code, IntPtr wParam, ref KBDLLHOOKSTRUCT k)
    {
        int lv;
        lock (gate) { lv = layoutVk; }
        // les touches envoyées par ce module (SendInput, flag LLKHF_INJECTED) passent sans être interceptées
        string ev = code < 0 || (k.flags & 0x10) != 0 ? null : k.vkCode == 0x7A ? "f11" : lv != 0 && k.vkCode == lv ? "layout" : null;
        if (ev != null)
        {
            bool isF11 = ev == "f11";
            int msg = wParam.ToInt32();
            bool down = msg == 0x0100 || msg == 0x0104;
            bool was = isF11 ? f11Down : layoutDown;
            if (!down && was) { if (isF11) f11Down = false; else layoutDown = false; return new IntPtr(1); }
            if (down)
            {
                IntPtr emb, top; bool off;
                lock (gate) { emb = embedded; top = topWin; off = parked; }
                IntPtr fg = GetForegroundWindow();
                if (emb != IntPtr.Zero && !off && fg != IntPtr.Zero && (fg == emb || fg == top || GetAncestor(fg, 3) == top || GetAncestor(fg, 2) == emb || SameProcess(fg, emb) || SameProcess(fg, top)))
                {
                    if (!was) Out("key " + ev);   // pas de répétition si la touche reste enfoncée
                    if (isF11) f11Down = true; else layoutDown = true;
                    return new IntPtr(1);
                }
            }
        }
        return CallNextHookEx(IntPtr.Zero, code, wParam, ref k);
    }

    // fenêtre d'un même processus (Dolphin dessine le jeu dans une autre fenêtre que celle intégrée)
    static bool SameProcess(IntPtr a, IntPtr b)
    {
        if (a == IntPtr.Zero || b == IntPtr.Zero) return false;
        uint pa, pb;
        GetWindowThreadProcessId(a, out pa);
        GetWindowThreadProcessId(b, out pb);
        return pa != 0 && pa == pb;
    }

    // plein écran du jeu : seul le menu natif (Win32) peut être retiré ; un menu dessiné par l'émulateur lui-même (Qt) reste
    static void Menu(bool hide)
    {
        IntPtr win;
        lock (gate) { win = embedded; }
        if (win == IntPtr.Zero || !IsWindow(win)) return;
        if (hide)
        {
            IntPtr m = GetMenu(win);
            if (m == IntPtr.Zero) return;
            lock (gate) { savedMenu = m; }
            SetMenu(win, IntPtr.Zero);
        }
        else
        {
            IntPtr m;
            lock (gate) { m = savedMenu; savedMenu = IntPtr.Zero; }
            if (m == IntPtr.Zero) return;
            SetMenu(win, m);
            DrawMenuBar(win);
        }
    }

    static void OnWinEvent(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time)
    {
        if (idObject != 0 || idChild != 0 || hwnd == IntPtr.Zero) return;
        if (ev != 0x8000 && ev != 0x8002 && ev != 0x800B) return;
        int want; string name; int dp;
        lock (gate) { want = hidePid; name = hideName; dp = dlgPid; }
        if (dp != 0 && GetAncestor(hwnd, 2) == hwnd)
        {
            uint wp;
            GetWindowThreadProcessId(hwnd, out wp);
            RECT dr;
            if ((int)wp == dp && ClassOf(hwnd) == "#32770" && GetWindowRect(hwnd, out dr) && dr.Left > OFF + 1000)
                SetWindowPos(hwnd, IntPtr.Zero, OFF, OFF, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
            if ((int)wp == dp) return;
        }
        if (want == 0) return;
        if (GetAncestor(hwnd, 2) != hwnd) return;   // fenêtres de premier niveau seulement (GA_ROOT)
        uint pid;
        GetWindowThreadProcessId(hwnd, out pid);
        if ((int)pid != want)
        {
            if (name == null) return;
            try
            {
                Process q = Process.GetProcessById((int)pid);
                if (q.ProcessName != name || q.StartTime < hideSince.AddSeconds(-2)) return;
            }
            catch (Exception) { return; }
        }
        RECT r;
        if (!GetWindowRect(hwnd, out r) || r.Left <= OFF + 1000) return;   // déjà caché
        lock (gate) { if (hidePid == 0) return; if (!hidden.ContainsKey(hwnd)) hidden[hwnd] = r; }
        SetWindowPos(hwnd, IntPtr.Zero, OFF, OFF, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    }

    static void HideStart(int pid)
    {
        string name = null;
        try { name = Process.GetProcessById(pid).ProcessName; } catch (Exception) { }
        lock (gate) { hidePid = pid; hideName = name; hideSince = DateTime.Now; hidden.Clear(); }
    }

    // fin du masquage ; restore = remettre les fenêtres cachées à leur place (intégration ratée : messages d'erreur, assistants…)
    static void HideStop(bool restore, IntPtr keep)
    {
        System.Collections.Generic.Dictionary<IntPtr, RECT> list;
        lock (gate) { hidePid = 0; hideName = null; list = hidden; hidden = new System.Collections.Generic.Dictionary<IntPtr, RECT>(); }
        foreach (System.Collections.Generic.KeyValuePair<IntPtr, RECT> kv in list)
        {
            if (kv.Key == keep || !IsWindow(kv.Key)) continue;
            RECT now;
            if (!restore && GetWindowRect(kv.Key, out now) && now.Left > OFF + 1000) continue;
            SetWindowPos(kv.Key, IntPtr.Zero, kv.Value.Left, kv.Value.Top, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        }
    }

    static void Out(string s)
    {
        lock (gate) { Console.WriteLine(s); Console.Out.Flush(); }
    }

    public static void Main(string[] args)
    {
        try { SetProcessDPIAware(); } catch (Exception) { }
        try { timeBeginPeriod(1); } catch (Exception) { }   // minuteur à 1 ms : sans ça Sleep(2) dure ~15 ms sous Windows
        StartHider();
        Out("ready");
        string line;
        while ((line = Console.ReadLine()) != null)
        {
            line = line.Trim();
            if (line.Length == 0) continue;
            try { Handle(line.Split(' ')); }
            catch (Exception ex) { Out("error " + ex.Message.Replace('\n', ' ').Replace('\r', ' ')); }
        }
        Release();
    }

    static void Handle(string[] p)
    {
        switch (p[0])
        {
            case "embed":
                int pid = int.Parse(p[1]);
                IntPtr parent = new IntPtr(long.Parse(p[2]));
                int x = int.Parse(p[3]), y = int.Parse(p[4]), w = int.Parse(p[5]), h = int.Parse(p[6]);
                int timeout = p.Length > 7 ? int.Parse(p[7]) : 20000;
                string mode = p.Length > 8 && p[8] == "overlay" ? "overlay" : "child";
                streamMode = p.Length > 9 && p[9] == "stream";   // mode stream : la fenêtre doit rester « capturable » (pas de WS_EX_TOOLWINDOW)
                lock (gate) { savedMenu = IntPtr.Zero; }
                HideStart(pid);   // tout de suite, avant que l'émulateur ait créé sa fenêtre
                Thread t = new Thread(delegate () { DoEmbed(pid, parent, x, y, w, h, timeout, mode); });
                t.IsBackground = true;
                t.Start();
                break;
            case "move":
                IntPtr cur;
                string m;
                lock (gate) { cur = embedded; m = curMode; rx = int.Parse(p[1]); ry = int.Parse(p[2]); rw = int.Parse(p[3]); rh = int.Parse(p[4]); }
                if (cur != IntPtr.Zero && !parked)
                {
                    if (m == "overlay") PlaceOverlay(cur, false);
                    else SetWindowPos(cur, IntPtr.Zero, rx, ry, rw, rh, SWP_NOZORDER | SWP_NOACTIVATE);
                }
                break;
            case "focus":
                Focus();
                break;
            case "hide":
            case "show":
                IntPtr hw;
                lock (gate) { hw = embedded; parked = p[0] == "hide"; }
                if (hw != IntPtr.Zero && IsWindow(hw))
                {
                    ShowWindow(hw, parked ? SW_HIDE : SW_SHOWNOACTIVATE);
                    if (!parked) Focus();
                }
                break;
            case "close":
                IntPtr c;
                lock (gate) { c = embedded; }
                if (c != IntPtr.Zero) PostMessage(c, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                break;
            case "menu":
                Menu(p.Length > 1 && p[1] == "hide");
                break;
            case "release":
                Release();
                break;
            case "lkey":
                lock (gate) { layoutVk = int.Parse(p[1]); layoutDown = false; }
                break;
            case "layout":
                string kind = p[1], arg = p.Length > 2 ? p[2] : "";
                Thread lt = new Thread(delegate ()
                {
                    string res;
                    try { res = Layout(kind, arg); } catch (Exception ex) { res = "fail " + ex.Message; }
                    Out("layout " + res.Replace('\n', ' ').Replace('\r', ' '));
                });
                lt.IsBackground = true;
                lt.Start();
                break;
            case "vol":
                Out(Volume(int.Parse(p[1]), p.Length > 2 ? int.Parse(p[2]) : -1, p.Length > 3 ? int.Parse(p[3]) : -1));
                break;
            case "quit":
                Release();
                Environment.Exit(0);
                break;
        }
    }

    // ---------- volume par application (sessions audio Windows, Core Audio) ----------
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCo { }
    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
    }
    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int Item(uint index, out IMMDevice device);
    }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    }
    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionManager2
    {
        [PreserveSig] int GetAudioSessionControl(IntPtr a, int b, out IntPtr c);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr a, int b, out IntPtr c);
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessions);
    }
    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetSession(int index, out IAudioSessionControl2 session);
    }
    [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionControl2
    {
        // IAudioSessionControl (9 méthodes, non utilisées ici : seules leurs places comptent)
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName(out IntPtr name);
        [PreserveSig] int SetDisplayName(IntPtr name, IntPtr ctx);
        [PreserveSig] int GetIconPath(out IntPtr path);
        [PreserveSig] int SetIconPath(IntPtr path, IntPtr ctx);
        [PreserveSig] int GetGroupingParam(out Guid g);
        [PreserveSig] int SetGroupingParam(IntPtr g, IntPtr ctx);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr n);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr n);
        // IAudioSessionControl2
        [PreserveSig] int GetSessionIdentifier(out IntPtr id);
        [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr id);
        [PreserveSig] int GetProcessId(out uint pid);
    }
    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISimpleAudioVolume
    {
        [PreserveSig] int SetMasterVolume(float level, ref Guid ctx);
        [PreserveSig] int GetMasterVolume(out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    // processus de l'émulateur : le pid lancé et ceux qui portent le même nom (certains émulateurs jouent le son dans un sous-processus)
    static System.Collections.Generic.HashSet<uint> EmuPids(int pid)
    {
        System.Collections.Generic.HashSet<uint> set = new System.Collections.Generic.HashSet<uint>();
        set.Add((uint)pid);
        try
        {
            string name = Process.GetProcessById(pid).ProcessName;
            foreach (Process q in Process.GetProcessesByName(name)) set.Add((uint)q.Id);
        }
        catch (Exception) { }
        return set;
    }

    static string Volume(int pid, int level, int mute)
    {
        System.Collections.Generic.HashSet<uint> pids = EmuPids(pid);
        Guid ctx = Guid.Empty, iidMgr = typeof(IAudioSessionManager2).GUID;
        float cur = -1; bool muted = false; int n = 0;
        IMMDeviceEnumerator en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCo();
        IMMDeviceCollection devs;
        if (en.EnumAudioEndpoints(0, 1, out devs) != 0) return "vol -1 0 0";   // sorties audio actives
        uint count; devs.GetCount(out count);
        for (uint i = 0; i < count; i++)
        {
            IMMDevice dev; if (devs.Item(i, out dev) != 0) continue;
            object o; if (dev.Activate(ref iidMgr, 23, IntPtr.Zero, out o) != 0) continue;   // CLSCTX_ALL
            IAudioSessionEnumerator ses; if (((IAudioSessionManager2)o).GetSessionEnumerator(out ses) != 0) continue;
            int sc; ses.GetCount(out sc);
            for (int k = 0; k < sc; k++)
            {
                IAudioSessionControl2 c; if (ses.GetSession(k, out c) != 0 || c == null) continue;
                uint sp; if (c.GetProcessId(out sp) != 0 || !pids.Contains(sp)) continue;
                ISimpleAudioVolume v = (ISimpleAudioVolume)c;
                if (level >= 0) v.SetMasterVolume(Math.Max(0, Math.Min(100, level)) / 100f, ref ctx);
                if (mute >= 0) v.SetMute(mute == 1, ref ctx);
                v.GetMasterVolume(out cur); v.GetMute(out muted);
                n++;
            }
        }
        return "vol " + (cur < 0 ? -1 : (int)Math.Round(cur * 100)) + " " + (muted ? 1 : 0) + " " + n;
    }

    static void DoEmbed(int pid, IntPtr parent, int x, int y, int w, int h, int timeoutMs, string mode)
    {
        DateTime start = DateTime.Now;
        DateTime deadline = start.AddMilliseconds(timeoutMs);
        string name = null;
        IntPtr win = IntPtr.Zero;
        while (DateTime.Now < deadline)
        {
            win = FindWindowFor(pid, ref name, start);
            if (win != IntPtr.Zero) break;
            Thread.Sleep(30);   // recherche rapide : la fenêtre de l'émulateur ne doit pas rester visible seule à l'écran
        }
        if (win == IntPtr.Zero)
        {
            HideStop(true, IntPtr.Zero);
            Out("error aucune fenetre trouvee pour le processus " + pid + (name != null ? " (" + name + ")" : " (deja ferme ?)"));
            return;
        }
        // aussitôt trouvée, la fenêtre part hors de l'écran (elle continue de se charger) : plus de liste de jeux ni d'écran blanc visibles
        SetWindowPos(win, IntPtr.Zero, OFF, OFF, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        Out("found " + win.ToInt64() + " mode " + mode);
        Thread.Sleep(300);   // laisse l'émulateur finir d'initialiser sa fenêtre
        lock (gate) { topWin = parent; curMode = mode; rx = x; ry = y; rw = w; rh = h; }
        HideStop(false, win);   // la fenêtre principale va être placée ; les autres (boîtes de dialogue) reviennent à l'écran
        string err = mode == "overlay" ? ApplyOverlay(win, parent) : Reparent(win, parent, x, y, w, h);
        if (err != null) { Out("error " + err); return; }
        lock (gate) { embedded = win; parked = false; }
        Out("embedded " + win.ToInt64());
        Focus();
        if (mode == "child")
        {
            // force un redessin de la surface vidéo : légère variation de taille puis retour (déclenche le « resize » de l'émulateur)
            Thread.Sleep(500);
            if (IsWindow(win))
            {
                SetWindowPos(win, IntPtr.Zero, x, y, w + 1, h, SWP_NOZORDER | SWP_NOACTIVATE);
                SetWindowPos(win, IntPtr.Zero, x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE);
                RedrawWindow(win, IntPtr.Zero, IntPtr.Zero, RDW_INVALIDATE | RDW_UPDATENOW | RDW_ALLCHILDREN | RDW_FRAME);
            }
        }
        int fast = 0;
        while (IsWindow(win))
        {
            if (mode == "overlay" && TrackOverlay(win)) fast = 200;   // Emuglob vient de bouger : on reste en suivi rapide
            Thread.Sleep(fast > 0 ? 2 : (mode == "overlay" ? 40 : 500));
            if (fast > 0) fast--;
        }
        lock (gate) { if (embedded == win) embedded = IntPtr.Zero; }
        Out("closed");
    }

    // fenêtre principale du processus lancé, ou d'un processus du même nom démarré juste après (lanceurs qui se relancent)
    static IntPtr FindWindowFor(int pid, ref string name, DateTime since)
    {
        try
        {
            Process p = Process.GetProcessById(pid);
            if (name == null) name = p.ProcessName;
            p.Refresh();
            IntPtr hw = p.MainWindowHandle;
            if (Usable(hw)) return hw;
        }
        catch (Exception) { }
        if (name != null)
        {
            foreach (Process q in Process.GetProcessesByName(name))
            {
                try
                {
                    if (q.StartTime < since.AddSeconds(-2)) continue;
                    q.Refresh();
                    if (Usable(q.MainWindowHandle)) return q.MainWindowHandle;
                }
                catch (Exception) { }
            }
        }
        return IntPtr.Zero;
    }

    static bool Usable(IntPtr hw)
    {
        if (hw == IntPtr.Zero || !IsWindowVisible(hw)) return false;
        RECT r;
        if (!GetWindowRect(hw, out r)) return false;
        return (r.Right - r.Left) >= 200 && (r.Bottom - r.Top) >= 150;   // ignore les petits écrans de démarrage
    }

    // ---------- mode « child » ----------
    static string Reparent(IntPtr win, IntPtr top, int x, int y, int w, int h)
    {
        if (!IsWindow(win)) return "la fenetre a disparu";
        // le moteur de rendu de Chromium (Chrome_RenderWidgetHostHWND) occupe toute la zone cliente : un frère placé « sous » lui serait invisible.
        // En devenant son ENFANT, la fenêtre est toujours dessinée au-dessus de son contenu.
        IntPtr target = FindWindowEx(top, IntPtr.Zero, "Chrome_RenderWidgetHostHWND", null);
        Out("parent " + (target != IntPtr.Zero ? "moteur de rendu " + target.ToInt64() : "fenetre principale " + top.ToInt64()));
        if (target == IntPtr.Zero) target = top;
        ShowWindow(win, SW_SHOWNORMAL);
        SetMenu(win, IntPtr.Zero);   // une fenêtre enfant ne peut pas avoir de menu natif
        uint style = (uint)(GetWindowLongPtr(win, GWL_STYLE).ToInt64() & 0xFFFFFFFFL);
        uint ex = (uint)(GetWindowLongPtr(win, GWL_EXSTYLE).ToInt64() & 0xFFFFFFFFL);
        style = (style & ~(WS_POPUP | WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX)) | WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN;
        ex = ex & ~(WS_EX_DLGMODALFRAME | WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_STATICEDGE | WS_EX_APPWINDOW);
        SetWindowLongPtr(win, GWL_STYLE, new IntPtr((long)style));      // style enfant AVANT SetParent (recommandation de la doc Win32)
        SetWindowLongPtr(win, GWL_EXSTYLE, new IntPtr((long)ex));
        SetParent(win, target);
        if (GetParent(win) != target) return "SetParent a echoue (code " + Marshal.GetLastWin32Error() + ")";
        SetWindowPos(win, IntPtr.Zero, x, y, w, h, SWP_FRAMECHANGED | SWP_SHOWWINDOW);   // sans SWP_NOZORDER : on veut aussi remonter la fenêtre au premier plan
        BringWindowToTop(win);
        RedrawWindow(win, IntPtr.Zero, IntPtr.Zero, RDW_INVALIDATE | RDW_UPDATENOW | RDW_ALLCHILDREN | RDW_FRAME);
        return null;
    }

    // ---------- mode « overlay » ----------
    static string ApplyOverlay(IntPtr win, IntPtr top)
    {
        if (!IsWindow(win)) return "la fenetre a disparu";
        ShowWindow(win, SW_SHOWNORMAL);
        uint style = (uint)(GetWindowLongPtr(win, GWL_STYLE).ToInt64() & 0xFFFFFFFFL);
        uint ex = (uint)(GetWindowLongPtr(win, GWL_EXSTYLE).ToInt64() & 0xFFFFFFFFL);
        // plus de cadre ni de barre de titre, mais on GARDE le menu natif (connexion RetroAchievements de RALibretro, par exemple)
        style = (style & ~(WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_CHILD)) | WS_POPUP | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN;
        ex = ex & ~(WS_EX_DLGMODALFRAME | WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_STATICEDGE | WS_EX_APPWINDOW | WS_EX_TOOLWINDOW);
        // pas de 2e icône dans la barre des tâches, sauf en mode stream : la capture de fenêtres ignore les fenêtres outils
        ex |= streamMode ? WS_EX_APPWINDOW : WS_EX_TOOLWINDOW;
        SetWindowLongPtr(win, GWL_STYLE, new IntPtr((long)style));
        SetWindowLongPtr(win, GWL_EXSTYLE, new IntPtr((long)ex));
        SetWindowLongPtr(win, GWLP_HWNDPARENT, top);   // « propriétaire » : la fenêtre reste au-dessus d'Emuglob et suit sa pile de fenêtres
        Out("parent proprietaire " + top.ToInt64());
        PlaceOverlay(win, true);
        return null;
    }

    static void PlaceOverlay(IntPtr win, bool frame)
    {
        IntPtr top; int x, y, w, h;
        lock (gate) { top = topWin; x = rx; y = ry; w = rw; h = rh; }
        POINT p; p.X = x; p.Y = y;
        ClientToScreen(top, ref p);
        SetWindowPos(win, IntPtr.Zero, p.X, p.Y, w, h, SWP_SHOWWINDOW | SWP_NOACTIVATE | (frame ? SWP_FRAMECHANGED : 0));
    }

    // garde la fenêtre collée sur la zone de jeu (déplacement / redimensionnement d'Emuglob, réduction, retour)
    // retourne true si la fenêtre a dû être déplacée (pour passer en suivi rapide)
    static bool TrackOverlay(IntPtr win)
    {
        IntPtr top; int x, y, w, h;
        lock (gate) { top = topWin; x = rx; y = ry; w = rw; h = rh; }
        if (!IsWindow(top)) return false;
        bool off;
        lock (gate) { off = parked; }
        if (off || IsIconic(top) || !IsWindowVisible(top))
        {
            if (IsWindowVisible(win)) ShowWindow(win, SW_HIDE);
            return false;
        }
        if (!IsWindowVisible(win)) ShowWindow(win, SW_SHOWNOACTIVATE);
        POINT p; p.X = x; p.Y = y;
        ClientToScreen(top, ref p);
        RECT r;
        if (!GetWindowRect(win, out r)) return false;
        if (r.Left == p.X && r.Top == p.Y && (r.Right - r.Left) == w && (r.Bottom - r.Top) == h) return false;
        // ASYNCWINDOWPOS : la demande est postée au thread de l'émulateur, on n'attend pas qu'il ait fini de dessiner son image
        SetWindowPos(win, IntPtr.Zero, p.X, p.Y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS);
        return true;
    }

    // ---------- disposition des écrans (DS / 3DS) : options natives de l'émulateur ----------
    const uint WM_COMMAND = 0x0111, WM_GETTEXT = 0x000D, CB_GETCOUNT = 0x0146, CB_GETCURSEL = 0x0147, CB_SETCURSEL = 0x014E, CB_GETLBTEXT = 0x0148, CB_GETLBTEXTLEN = 0x0149;
    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr dlg, int id);
    [DllImport("user32.dll")] static extern uint GetMenuState(IntPtr menu, uint id, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, System.Text.StringBuilder s, int max);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")] static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr res);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeoutS(IntPtr hwnd, uint msg, IntPtr w, System.Text.StringBuilder l, uint flags, uint ms, out IntPtr res);
    delegate bool EnumProc(IntPtr hwnd, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr l);
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public KEYBDINPUT ki; public long pad; }
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);

    static string ClassOf(IntPtr hwnd)
    {
        System.Text.StringBuilder sb = new System.Text.StringBuilder(64);
        GetClassName(hwnd, sb, 64);
        return sb.ToString();
    }
    static int SM(IntPtr hwnd, uint msg, int w, IntPtr l)
    {
        IntPtr r;
        if (SendMessageTimeout(hwnd, msg, new IntPtr(w), l, 0x0002, 1500, out r) == IntPtr.Zero) return -1;   // SMTO_ABORTIFHUNG
        return r.ToInt32();
    }
    static string SMText(IntPtr hwnd, uint msg, int w, int len)
    {
        System.Text.StringBuilder sb = new System.Text.StringBuilder(Math.Max(len, 0) + 2);
        IntPtr r;
        SendMessageTimeoutS(hwnd, msg, new IntPtr(w), sb, 0x0002, 1500, out r);
        return sb.ToString().Trim();
    }
    static int FindItem(IntPtr combo, System.Text.RegularExpressions.Regex re)
    {
        int n = SM(combo, CB_GETCOUNT, 0, IntPtr.Zero);
        for (int i = 0; i < n; i++)
        {
            int len = SM(combo, CB_GETLBTEXTLEN, i, IntPtr.Zero);
            if (len > 0 && re.IsMatch(SMText(combo, CB_GETLBTEXT, i, len))) return i;
        }
        return -1;
    }
    static string Items(IntPtr combo)
    {
        int n = SM(combo, CB_GETCOUNT, 0, IntPtr.Zero);
        System.Text.StringBuilder all = new System.Text.StringBuilder(n + " :");
        for (int i = 0; i < n && i < 12; i++) all.Append(" [" + SMText(combo, CB_GETLBTEXT, i, Math.Max(SM(combo, CB_GETLBTEXTLEN, i, IntPtr.Zero), 64)) + "]");
        return all.ToString();
    }
    static IntPtr FindDialog(uint pid)
    {
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            uint wp;
            GetWindowThreadProcessId(h, out wp);
            if (wp == pid && IsWindowVisible(h) && ClassOf(h) == "#32770") { found = h; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }
    static void Keys(string arg)
    {
        string[] parts = arg.Split('+');
        INPUT[] ins = new INPUT[parts.Length * 2];
        for (int i = 0; i < parts.Length; i++)
        {
            ushort vk = (ushort)int.Parse(parts[i]);
            ins[i].type = 1; ins[i].ki.vk = vk;
            ins[ins.Length - 1 - i].type = 1; ins[ins.Length - 1 - i].ki.vk = vk; ins[ins.Length - 1 - i].ki.flags = 0x0002;   // KEYEVENTF_KEYUP, dans l'ordre inverse
        }
        int size = Marshal.SizeOf(typeof(INPUT));
        SendInput((uint)parts.Length, ins, size);
        Thread.Sleep(60);   // l'émulateur doit voir la touche enfoncée au moins une image
        INPUT[] up = new INPUT[parts.Length];
        Array.Copy(ins, parts.Length, up, 0, parts.Length);
        SendInput((uint)parts.Length, up, size);
    }

    static string Layout(string kind, string arg)
    {
        IntPtr win;
        lock (gate) { win = embedded; }
        if (win == IntPtr.Zero || !IsWindow(win)) return "fail fenêtre de l'émulateur introuvable";
        if (kind == "key")   // raccourci de l'émulateur (Azahar : « Toggle Screen Layout »)
        {
            Focus();
            Thread.Sleep(80);
            Keys(arg);
            return "ok key";
        }
        if (kind == "menu")   // DeSmuME : commandes du menu Affichage > Disposition (vertical / horizontal)
        {
            string[] ids = arg.Split(',');
            uint v = uint.Parse(ids[0]), h = uint.Parse(ids[1]);
            IntPtr m = GetMenu(win);
            if (m == IntPtr.Zero) lock (gate) { m = savedMenu; }
            bool horiz = lastHoriz;
            if (m != IntPtr.Zero)
            {
                uint st = GetMenuState(m, h, 0);   // MF_BYCOMMAND, cherche aussi dans les sous-menus
                if (st != 0xFFFFFFFF) horiz = (st & 0x8) != 0;   // MF_CHECKED
            }
            PostMessage(win, WM_COMMAND, new IntPtr(horiz ? v : h), IntPtr.Zero);
            lastHoriz = !horiz;
            Focus();
            return "ok " + (horiz ? "tb" : "lr");
        }
        if (kind != "ralib") return "fail mode inconnu";
        // RALibretro : réglages du core (Settings > Core Config, IDM_CORE_CONFIG 40003) ouverts hors de l'écran,
        // option « Screen Layout (#1) » basculée entre Top/Bottom et Left/Right (#2 = l'inverse, pour garder le bouton R3 de melonDS DS), puis OK
        uint pid;
        GetWindowThreadProcessId(win, out pid);
        System.Text.RegularExpressions.RegexOptions ci = System.Text.RegularExpressions.RegexOptions.IgnoreCase;
        System.Text.RegularExpressions.Regex L1 = new System.Text.RegularExpressions.Regex(@"^(screens?\s*)?layout(\s*#?\s*1)?$", ci);
        System.Text.RegularExpressions.Regex L2 = new System.Text.RegularExpressions.Regex(@"^(screens?\s*)?layout\s*#?\s*2$", ci);
        System.Text.RegularExpressions.Regex TB = new System.Text.RegularExpressions.Regex(@"^(top\s*[/\-]\s*bottom|vertical)\b", ci);
        System.Text.RegularExpressions.Regex LR = new System.Text.RegularExpressions.Regex(@"^(left\s*[/\-]\s*right|horizontal)\b", ci);
        lock (gate) { dlgPid = (int)pid; }
        IntPtr dlg = IntPtr.Zero;
        try
        {
            PostMessage(win, WM_COMMAND, new IntPtr(40003), IntPtr.Zero);
            for (int i = 0; i < 80 && dlg == IntPtr.Zero; i++) { Thread.Sleep(40); dlg = FindDialog(pid); }
            if (dlg == IntPtr.Zero) return "fail réglages du core introuvables";
            Thread.Sleep(60);
            IntPtr c1 = IntPtr.Zero, c2 = IntPtr.Zero;
            IntPtr cat = GetDlgItem(dlg, 49999);
            int ncat = cat == IntPtr.Zero ? 1 : Math.Max(1, SM(cat, CB_GETCOUNT, 0, IntPtr.Zero));
            for (int c = 0; c < ncat && c1 == IntPtr.Zero; c++)
            {
                if (cat != IntPtr.Zero)
                {
                    SM(cat, CB_SETCURSEL, c, IntPtr.Zero);
                    SM(dlg, WM_COMMAND, (1 << 16) | 49999, cat);   // CBN_SELCHANGE : la page de la catégorie est affichée
                }
                for (int id = 0; id < 400; id++)
                {
                    IntPtr lb = GetDlgItem(dlg, 50000 + id);
                    if (lb == IntPtr.Zero || !IsWindowVisible(lb)) break;
                    string t = SMText(lb, WM_GETTEXT, 256, 256);
                    if (c1 == IntPtr.Zero && L1.IsMatch(t)) c1 = GetDlgItem(dlg, 51000 + id);
                    else if (c2 == IntPtr.Zero && L2.IsMatch(t)) c2 = GetDlgItem(dlg, 51000 + id);
                }
            }
            if (c1 == IntPtr.Zero) { PostMessage(dlg, WM_COMMAND, new IntPtr(2), IntPtr.Zero); return "fail option de disposition introuvable dans ce core"; }
            int tb1 = FindItem(c1, TB), lr1 = FindItem(c1, LR);
            int n1 = SM(c1, CB_GETCOUNT, 0, IntPtr.Zero);
            if ((tb1 < 0 || lr1 < 0) && n1 >= 3) { tb1 = 0; lr1 = 2; }   // textes illisibles : ordre des cores DS (Top/Bottom, Bottom/Top, Left/Right…)
            if (tb1 < 0 || lr1 < 0) { PostMessage(dlg, WM_COMMAND, new IntPtr(2), IntPtr.Zero); return "fail valeurs de disposition inconnues (" + Items(c1) + ")"; }
            bool toLR = SM(c1, CB_GETCURSEL, 0, IntPtr.Zero) != lr1;
            SM(c1, CB_SETCURSEL, toLR ? lr1 : tb1, IntPtr.Zero);
            if (c2 != IntPtr.Zero)
            {
                int tb2 = FindItem(c2, TB), lr2 = FindItem(c2, LR);
                if ((tb2 < 0 || lr2 < 0) && SM(c2, CB_GETCOUNT, 0, IntPtr.Zero) >= 3) { tb2 = 0; lr2 = 2; }
                if (tb2 >= 0 && lr2 >= 0) SM(c2, CB_SETCURSEL, toLR ? tb2 : lr2, IntPtr.Zero);
            }
            PostMessage(dlg, WM_COMMAND, new IntPtr(1), IntPtr.Zero);   // IDOK : RALibretro envoie les nouvelles options au core
            dlg = IntPtr.Zero;
            return "ok " + (toLR ? "lr" : "tb") + " " + Items(c1);
        }
        finally
        {
            if (dlg != IntPtr.Zero && IsWindow(dlg)) PostMessage(dlg, WM_COMMAND, new IntPtr(2), IntPtr.Zero);   // IDCANCEL
            Thread.Sleep(250);   // la fenêtre se ferme encore cachée
            lock (gate) { dlgPid = 0; }
            Focus();
        }
    }

    static void Focus()
    {
        IntPtr win; string m;
        lock (gate) { win = embedded; m = curMode; }
        if (win == IntPtr.Zero) return;
        uint pid;
        uint tid = GetWindowThreadProcessId(win, out pid);
        uint me = GetCurrentThreadId();
        if (m == "overlay")
        {
            uint fpid;
            uint ftid = GetWindowThreadProcessId(GetForegroundWindow(), out fpid);
            AttachThreadInput(me, ftid, true);
            SetForegroundWindow(win);
            AttachThreadInput(me, ftid, false);
            return;
        }
        AttachThreadInput(me, tid, true);
        SetFocus(win);
        AttachThreadInput(me, tid, false);
    }

    static void Release()
    {
        IntPtr win;
        lock (gate) { win = embedded; embedded = IntPtr.Zero; parked = false; }
        if (win == IntPtr.Zero || !IsWindow(win)) return;
        IntPtr sm;
        lock (gate) { sm = savedMenu; savedMenu = IntPtr.Zero; }
        if (sm != IntPtr.Zero) SetMenu(win, sm);   // menu retiré par le plein écran du jeu : rendu à l'émulateur
        uint style = (uint)(GetWindowLongPtr(win, GWL_STYLE).ToInt64() & 0xFFFFFFFFL);
        style = (style & ~WS_CHILD & ~WS_POPUP) | WS_OVERLAPPEDWINDOW | WS_VISIBLE;
        SetWindowLongPtr(win, GWLP_HWNDPARENT, IntPtr.Zero);
        SetParent(win, IntPtr.Zero);
        SetWindowLongPtr(win, GWL_STYLE, new IntPtr((long)style));
        SetWindowPos(win, IntPtr.Zero, 100, 100, 1024, 768, SWP_NOZORDER | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
    }
}
