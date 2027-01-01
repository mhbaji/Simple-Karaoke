// Mesin suara native: mic -> speaker lewat WASAPI shared mode dengan periode terkecil
// (IAudioClient3). Shared mode dipakai supaya musik YouTube di browser tetap berbunyi.
// Dikompilasi dengan csc.exe bawaan Windows (C# 5), tanpa dependensi.
//
//   mic-engine.exe list
//   mic-engine.exe run [idMic] [idOutput]   ("-" = default Windows)
//
// Perintah lewat stdin: "gain <0-2>", "monitor <0|1>", "echo <0-1>", "quit".
// Keluaran stdout: satu objek JSON per baris.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumerator { }

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator
{
    void EnumAudioEndpoints(int flow, int stateMask, out IMMDeviceCollection devices);
    void GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
    void GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
}

[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceCollection
{
    void GetCount(out int count);
    void Item(int index, out IMMDevice device);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice
{
    void Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object result);
    void OpenPropertyStore(int access, out IPropertyStore store);
    void GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
}

[Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPropertyStore
{
    void GetCount(out int count);
    void GetAt(int index, out PropertyKey key);
    void GetValue(ref PropertyKey key, out PropVariant value);
}

[StructLayout(LayoutKind.Sequential)]
struct PropertyKey { public Guid fmtid; public int pid; }

[StructLayout(LayoutKind.Sequential)]
struct PropVariant { public short vt, r1, r2, r3; public IntPtr p, p2; }

[StructLayout(LayoutKind.Sequential)]
struct ClientProperties { public int cbSize, isOffload, category, options; }

[StructLayout(LayoutKind.Sequential, Pack = 1)]
struct WaveFormat
{
    public ushort tag, channels;
    public uint rate, bytesPerSec;
    public ushort blockAlign, bits, extraSize;
}

// Urutan metode harus sama persis dengan vtable IAudioClient, IAudioClient2, IAudioClient3.
[Guid("7ED4EE07-8E67-4CD4-8C1A-2B7A5987AD42"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioClient3
{
    void Initialize(int shareMode, int flags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
    void GetBufferSize(out uint frames);
    void GetStreamLatency(out long latency);
    void GetCurrentPadding(out uint frames);
    void IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
    void GetMixFormat(out IntPtr format);
    void GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
    void Start();
    void Stop();
    void Reset();
    void SetEventHandle(IntPtr handle);
    void GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    void IsOffloadCapable(int category, out int capable);
    void SetClientProperties(ref ClientProperties properties);
    void GetBufferSizeLimits(IntPtr format, int eventDriven, out long min, out long max);
    void GetSharedModeEnginePeriod(IntPtr format, out uint def, out uint fundamental, out uint min, out uint max);
    void GetCurrentSharedModeEnginePeriod(out IntPtr format, out uint period);
    void InitializeSharedAudioStream(int flags, uint periodFrames, IntPtr format, IntPtr sessionGuid);
}

[Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioCaptureClient
{
    void GetBuffer(out IntPtr data, out uint frames, out int flags, out long devicePosition, out long qpcPosition);
    void ReleaseBuffer(uint frames);
    void GetNextPacketSize(out uint frames);
}

[Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioRenderClient
{
    void GetBuffer(uint frames, out IntPtr data);
    void ReleaseBuffer(uint frames, int flags);
}

class Stream_
{
    public IAudioClient3 Client;
    public WaveFormat Format;
    public bool IsFloat;
    public uint Period, BufferFrames;
    public bool LowLatency, Raw;
    public AutoResetEvent Ready = new AutoResetEvent(false);

    const int EventCallback = 0x00040000;

    public static Stream_ Open(IMMDevice device)
    {
        // Coba mode "raw" (tanpa efek Windows/driver) dulu, lalu mode biasa.
        try { return Open(device, true); }
        catch (Exception) { return Open(device, false); }
    }

    static Stream_ Open(IMMDevice device, bool raw)
    {
        var s = new Stream_();
        Guid iid = typeof(IAudioClient3).GUID;
        object obj;
        device.Activate(ref iid, 23, IntPtr.Zero, out obj);
        s.Client = (IAudioClient3)obj;

        if (raw)
        {
            var props = new ClientProperties();
            props.cbSize = Marshal.SizeOf(typeof(ClientProperties));
            props.options = 1; // AUDCLNT_STREAMOPTIONS_RAW
            s.Client.SetClientProperties(ref props);
            s.Raw = true;
        }

        IntPtr format;
        s.Client.GetMixFormat(out format);
        s.Format = (WaveFormat)Marshal.PtrToStructure(format, typeof(WaveFormat));
        // WAVE_FORMAT_EXTENSIBLE: byte pertama SubFormat (offset 24) = 3 berarti float.
        s.IsFloat = s.Format.tag == 3 || (s.Format.tag == 0xFFFE && Marshal.ReadInt32(format, 24) == 3);
        if (!(s.IsFloat && s.Format.bits == 32) && s.Format.bits != 16)
            throw new Exception("Format audio perangkat tidak didukung");

        try
        {
            uint def, fundamental, min, max;
            s.Client.GetSharedModeEnginePeriod(format, out def, out fundamental, out min, out max);
            s.Client.InitializeSharedAudioStream(EventCallback, min, format, IntPtr.Zero);
            s.Period = min;
            s.LowLatency = min < def;
        }
        catch (COMException)
        {
            // Driver tidak mendukung periode kecil: pakai shared mode biasa.
            device.Activate(ref iid, 23, IntPtr.Zero, out obj);
            s.Client = (IAudioClient3)obj;
            s.Raw = false;
            long def, min;
            s.Client.GetDevicePeriod(out def, out min);
            s.Client.Initialize(0, EventCallback, 0, 0, format, IntPtr.Zero);
            s.Period = (uint)(def * s.Format.rate / 10000000);
        }
        Marshal.FreeCoTaskMem(format);
        s.Client.GetBufferSize(out s.BufferFrames);
        s.Client.SetEventHandle(s.Ready.SafeWaitHandle.DangerousGetHandle());
        return s;
    }

    public object Service(Type type)
    {
        Guid iid = type.GUID;
        object service;
        Client.GetService(ref iid, out service);
        return service;
    }

    public double Milliseconds(double frames) { return frames * 1000.0 / Format.rate; }
}

class Program
{
    static volatile float gain = 1f, monitor = 0f, echo = 0.25f;
    static volatile bool running = true;
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    [DllImport("ole32.dll")]
    static extern int PropVariantClear(ref PropVariant value);

    [DllImport("avrt.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr AvSetMmThreadCharacteristics(string task, ref int index);

    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        try
        {
            var devices = (IMMDeviceEnumerator)new MMDeviceEnumerator();
            if (args.Length > 0 && args[0] == "list") { List(devices); return 0; }
            if (args.Length > 0 && args[0] == "run") { Run(devices, DeviceArg(args, 1), DeviceArg(args, 2)); return 0; }
            Console.Error.WriteLine("Pemakaian: mic-engine list | run [idMic] [idOutput]");
            return 2;
        }
        catch (Exception e)
        {
            Console.WriteLine("{\"type\":\"error\",\"message\":" + Json(Explain(e)) + "}");
            return 1;
        }
    }

    // Kode error WASAPI yang umum diterjemahkan supaya bisa ditindaklanjuti.
    static string Explain(Exception e)
    {
        switch ((uint)Marshal.GetHRForException(e))
        {
            case 0x88890004:
                return "Perangkat audio tercabut atau berubah. Cek kabel mic dan speaker, pilih mic lagi, lalu aktifkan.";
            case 0x8889000A:
                return "Perangkat audio sedang dikuasai aplikasi lain. Tutup aplikasi itu lalu coba lagi.";
            case 0x80070005:
                return "Akses mikrofon ditolak. Izinkan di Settings > Privacy & security > Microphone.";
            default:
                return e.Message;
        }
    }

    static string Json(string text)
    {
        var b = new StringBuilder("\"");
        foreach (char c in text)
        {
            if (c == '"' || c == '\\') b.Append('\\').Append(c);
            else if (c < ' ') b.Append(' ');
            else b.Append(c);
        }
        return b.Append('"').ToString();
    }

    static string DeviceArg(string[] args, int index)
    {
        return args.Length > index && args[index] != "-" ? args[index] : null;
    }

    static void List(IMMDeviceEnumerator enumerator)
    {
        Console.WriteLine("{\"inputs\":" + Devices(enumerator, 1) + ",\"outputs\":" + Devices(enumerator, 0) + "}");
    }

    // flow: 0 = output, 1 = input
    static string Devices(IMMDeviceEnumerator enumerator, int flow)
    {
        string defaultId = null;
        try
        {
            IMMDevice def;
            enumerator.GetDefaultAudioEndpoint(flow, 0, out def);
            def.GetId(out defaultId);
        }
        catch (COMException) { }

        IMMDeviceCollection collection;
        enumerator.EnumAudioEndpoints(flow, 1, out collection); // hanya perangkat yang aktif
        int count;
        collection.GetCount(out count);
        var items = new List<string>();
        for (int i = 0; i < count; i++)
        {
            IMMDevice device;
            collection.Item(i, out device);
            string id;
            device.GetId(out id);
            string name = DeviceName(device);
            var item = "{\"id\":" + Json(id) + ",\"name\":" + Json(name) + ",\"default\":" + (id == defaultId ? "true" : "false") + "}";
            if (id == defaultId) items.Insert(0, item); else items.Add(item);
        }
        return "[" + string.Join(",", items.ToArray()) + "]";
    }

    static string DeviceName(IMMDevice device)
    {
        IPropertyStore store;
        device.OpenPropertyStore(0, out store);
        var key = new PropertyKey { fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), pid = 14 };
        PropVariant value;
        store.GetValue(ref key, out value);
        string name = Marshal.PtrToStringUni(value.p) ?? "Perangkat audio";
        PropVariantClear(ref value);
        return name;
    }

    static void ReadCommands()
    {
        string line;
        while ((line = Console.ReadLine()) != null)
        {
            var parts = line.Split(' ');
            if (parts[0] == "quit") break;
            float value;
            if (parts.Length < 2 || !float.TryParse(parts[1], NumberStyles.Float, Inv, out value)) continue;
            if (parts[0] == "gain") gain = Math.Max(0, Math.Min(2, value));
            if (parts[0] == "monitor") monitor = value > 0 ? 1 : 0;
            if (parts[0] == "echo") echo = Math.Max(0, Math.Min(1, value));
        }
        running = false; // stdin ditutup: server sudah berhenti
    }

    static void Run(IMMDeviceEnumerator enumerator, string micId, string outputId)
    {
        IMMDevice micDevice, speakerDevice;
        if (micId == null) enumerator.GetDefaultAudioEndpoint(1, 0, out micDevice);
        else enumerator.GetDevice(micId, out micDevice);
        if (outputId == null) enumerator.GetDefaultAudioEndpoint(0, 0, out speakerDevice);
        else enumerator.GetDevice(outputId, out speakerDevice);

        var mic = Stream_.Open(micDevice);
        var speaker = Stream_.Open(speakerDevice);
        var capture = (IAudioCaptureClient)mic.Service(typeof(IAudioCaptureClient));
        var render = (IAudioRenderClient)speaker.Service(typeof(IAudioRenderClient));

        // Antrean sampel mono dari mic. Dijaga sependek mungkin supaya jeda tidak menumpuk.
        var ring = new float[1 << 16];
        int mask = ring.Length - 1;
        long written = 0;
        double read = 0;
        double step = (double)mic.Format.rate / speaker.Format.rate; // resampling linear
        int target = (int)(mic.Period + speaker.Period * step);

        var delay = new float[(int)(speaker.Format.rate * 0.18)];
        int delayPos = 0;

        var wave = new float[128];
        int waveCount = 0, waveSkip = 0;
        float peak = 0;
        double energy = 0;
        long energyCount = 0;
        var waveEvery = Math.Max(1, (int)(mic.Format.rate * 0.02 / wave.Length));

        var input = new float[mic.BufferFrames * mic.Format.channels];
        var inputShort = new short[input.Length];
        var output = new float[speaker.BufferFrames * speaker.Format.channels];
        var outputShort = new short[output.Length];

        var commands = new Thread(ReadCommands);
        commands.IsBackground = true;
        commands.Start();

        int task = 0;
        AvSetMmThreadCharacteristics("Pro Audio", ref task);

        speaker.Client.Start();
        mic.Client.Start();

        long streamIn, streamOut;
        mic.Client.GetStreamLatency(out streamIn);
        speaker.Client.GetStreamLatency(out streamOut);
        // Perkiraan: satu periode rekam + antrean + dua periode putar + jeda yang dilaporkan driver.
        double estimate = mic.Milliseconds(mic.Period) + speaker.Milliseconds(speaker.Period * 2)
            + (streamIn + streamOut) / 10000.0;
        Console.WriteLine(string.Format(Inv,
            "{{\"type\":\"info\",\"latencyMs\":{0:0},\"micPeriodMs\":{1:0.0},\"speakerPeriodMs\":{2:0.0},\"lowLatency\":{3},\"raw\":{4},\"output\":{5}}}",
            estimate, mic.Milliseconds(mic.Period), speaker.Milliseconds(speaker.Period),
            mic.LowLatency && speaker.LowLatency ? "true" : "false",
            mic.Raw && speaker.Raw ? "true" : "false", Json(DeviceName(speakerDevice))));

        var events = new WaitHandle[] { mic.Ready, speaker.Ready };
        var clock = System.Diagnostics.Stopwatch.StartNew();
        while (running)
        {
            if (WaitHandle.WaitAny(events, 500) == WaitHandle.WaitTimeout) continue;

            // 1. Ambil semua paket dari mic.
            uint packet;
            capture.GetNextPacketSize(out packet);
            while (packet > 0)
            {
                IntPtr data;
                uint frames;
                int flags;
                long devicePosition, qpc;
                capture.GetBuffer(out data, out frames, out flags, out devicePosition, out qpc);
                int channels = mic.Format.channels;
                int samples = (int)frames * channels;
                bool silent = (flags & 2) != 0;
                if (!silent)
                {
                    if (mic.IsFloat) Marshal.Copy(data, input, 0, samples);
                    else
                    {
                        Marshal.Copy(data, inputShort, 0, samples);
                        for (int i = 0; i < samples; i++) input[i] = inputShort[i] / 32768f;
                    }
                }
                for (int f = 0; f < frames; f++)
                {
                    // Mic mono sering muncul sebagai stereo dengan satu kanal kosong: ambil yang terkuat.
                    float value = 0;
                    if (!silent)
                        for (int c = 0; c < channels; c++)
                            if (Math.Abs(input[f * channels + c]) > Math.Abs(value)) value = input[f * channels + c];
                    value *= gain;
                    ring[written++ & mask] = value;
                    energy += value * value;
                    energyCount++;
                    if (Math.Abs(value) > Math.Abs(peak)) peak = value;
                    if (++waveSkip >= waveEvery)
                    {
                        if (waveCount < wave.Length) wave[waveCount++] = Math.Max(-1, Math.Min(1, peak));
                        waveSkip = 0;
                        peak = 0;
                    }
                }
                capture.ReleaseBuffer(frames);
                capture.GetNextPacketSize(out packet);
            }

            // 2. Isi speaker sebanyak dua periode saja.
            uint padding;
            speaker.Client.GetCurrentPadding(out padding);
            int want = (int)Math.Min(speaker.Period * 2, speaker.BufferFrames) - (int)padding;
            if (want > 0)
            {
                if (written - read > target * 2) read = written - target; // buang sisa yang menumpuk
                IntPtr data;
                render.GetBuffer((uint)want, out data);
                int channels = speaker.Format.channels;
                for (int f = 0; f < want; f++)
                {
                    float dry = 0;
                    long index = (long)read;
                    if (index + 1 < written)
                    {
                        float frac = (float)(read - index);
                        dry = ring[index & mask] * (1 - frac) + ring[(index + 1) & mask] * frac;
                        read += step;
                    }
                    dry *= monitor;
                    float send = dry * echo * 0.8f;
                    float wet = delay[delayPos];
                    delay[delayPos] = send + wet * 0.35f;
                    delayPos = (delayPos + 1) % delay.Length;
                    float mixed = Math.Max(-1, Math.Min(1, dry + wet));
                    for (int c = 0; c < channels; c++) output[f * channels + c] = c < 2 ? mixed : 0;
                }
                if (speaker.IsFloat) Marshal.Copy(output, 0, data, want * channels);
                else
                {
                    for (int i = 0; i < want * channels; i++) outputShort[i] = (short)(output[i] * 32767);
                    Marshal.Copy(outputShort, 0, data, want * channels);
                }
                render.ReleaseBuffer((uint)want, 0);
            }

            // 3. Kirim data grafik sekitar 25 kali per detik.
            if (clock.ElapsedMilliseconds >= 40 && energyCount > 0)
            {
                var b = new StringBuilder("{\"type\":\"wave\",\"level\":");
                b.Append(Math.Sqrt(energy / energyCount).ToString("0.000", Inv)).Append(",\"samples\":[");
                for (int i = 0; i < waveCount; i++)
                    b.Append(i == 0 ? "" : ",").Append(wave[i].ToString("0.00", Inv));
                Console.WriteLine(b.Append("]}").ToString());
                waveCount = 0;
                energy = 0;
                energyCount = 0;
                clock.Restart();
            }
        }
        mic.Client.Stop();
        speaker.Client.Stop();
    }
}
