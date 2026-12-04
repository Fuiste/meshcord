using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Advertisement;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Devices.Enumeration;
using Windows.Storage.Streams;

// Windows owns pairing UI, GATT and link handles. MeshCore commands live in the station.
internal static class StationBle {
    private static readonly Guid Nus = new Guid("6e400001-b5a3-f393-e0a9-e50e24dcca9e");
    private static readonly Guid Rx = new Guid("6e400002-b5a3-f393-e0a9-e50e24dcca9e");
    private static readonly Guid Tx = new Guid("6e400003-b5a3-f393-e0a9-e50e24dcca9e");
    private static readonly object Output = new object();

    private sealed class Candidate {
        public string address { get; set; }
        public string name { get; set; }
        public bool paired { get; set; }
        public bool nearby { get; set; }
    }

    private static void Emit(string text) {
        lock(Output) { Console.WriteLine(text); Console.Out.Flush(); }
    }

    private static string Address(string text) {
        string value = (text ?? "").Replace(":", "").Replace("-", "").ToLowerInvariant();
        if (value.Length != 12 || !value.All(Uri.IsHexDigit)) throw new ArgumentException("Invalid bluetooth address");
        return value;
    }

    private static async Task Scan() {
        var known = new Dictionary<string, Candidate>();
        var gate = new object();
        var watcher = new BluetoothLEAdvertisementWatcher { ScanningMode = BluetoothLEScanningMode.Active };
        var stopped=new TaskCompletionSource<BluetoothError>(TaskCreationOptions.RunContinuationsAsynchronously);
        watcher.Stopped+=delegate(BluetoothLEAdvertisementWatcher sender,BluetoothLEAdvertisementWatcherStoppedEventArgs status) {
            stopped.TrySetResult(status.Error);
        };
        watcher.Received += delegate(BluetoothLEAdvertisementWatcher sender, BluetoothLEAdvertisementReceivedEventArgs update) {
            string address = update.BluetoothAddress.ToString("x12");
            string name = update.Advertisement.LocalName ?? "";
            lock(gate) {
                Candidate item;
                if (!known.TryGetValue(address, out item)) {
                    if (!update.Advertisement.ServiceUuids.Contains(Nus) && name.IndexOf("meshcore", StringComparison.OrdinalIgnoreCase) < 0) return;
                    if (known.Count >= 256) return;
                    item = new Candidate { address = address, name = "" };
                    known.Add(address,item);
                }
                item.nearby = true;
                if (!String.IsNullOrWhiteSpace(name)) item.name = name;
            }
        };
        var paired = await DeviceInformation.FindAllAsync(BluetoothLEDevice.GetDeviceSelectorFromPairingState(true),
            new [] { "System.Devices.Aep.DeviceAddress" },DeviceInformationKind.AssociationEndpoint);
        foreach (var device in paired.Take(256)) {
            object addressValue;
            if (!device.Properties.TryGetValue("System.Devices.Aep.DeviceAddress",out addressValue)) continue;
            string raw=(addressValue as string ?? "").Replace(":","").Replace("-","");
            if(raw.Length!=12 || !raw.All(Uri.IsHexDigit)) continue;
            string key=raw.ToLowerInvariant();
            known[key] = new Candidate { address = key, name = device.Name ?? "", paired = true };
        }
        watcher.Start();
        try {
            if(await Task.WhenAny(stopped.Task,Task.Delay(4000))==stopped.Task && await stopped.Task!=BluetoothError.Success)
                throw new InvalidOperationException("Windows could not scan for Bluetooth radios");
        }
        finally { watcher.Stop(); }
        lock(gate) {
            var json = new JavaScriptSerializer();
            foreach (var item in known.Values.OrderBy(item => item.address)) {
                if (item.name.Length>120) item.name=item.name.Substring(0,120);
                Emit(json.Serialize(item));
            }
        }
    }

    private static async Task<DeviceInformation> Find(string address) {
        var selector=BluetoothLEDevice.GetDeviceSelectorFromBluetoothAddress(Convert.ToUInt64(address,16));
        var devices=await DeviceInformation.FindAllAsync(selector, new string[0],DeviceInformationKind.AssociationEndpoint);
        if(devices.Count!=1) throw new InvalidOperationException("Bluetooth address unavailable or ambiguous; scan again");
        return devices[0];
    }

    private static async Task Pair(string address) {
        var info = await Find(address);
        if(!info.Pairing.IsPaired) {
            var result = await info.Pairing.PairAsync(DevicePairingProtectionLevel.EncryptionAndAuthentication);
            if(result.Status!=DevicePairingResultStatus.Paired && result.Status!=DevicePairingResultStatus.AlreadyPaired)
                throw new InvalidOperationException("Windows pairing did not complete: "+result.Status);
        }
        Emit("PAIRED");
    }

    private static async Task<GattCharacteristic> Characteristic(GattDeviceService service, Guid id) {
        var result = await service.GetCharacteristicsForUuidAsync(id,BluetoothCacheMode.Uncached);
        if(result.Status!=GattCommunicationStatus.Success || result.Characteristics.Count!=1)
            throw new InvalidOperationException("Nordic UART characteristic unavailable");
        return result.Characteristics[0];
    }

    private static async Task Connect(string address) {
        var info=await Find(address);
        if(!info.Pairing.IsPaired) throw new InvalidOperationException("Pair this companion in Windows before connecting");
        using(var device=await BluetoothLEDevice.FromIdAsync(info.Id)) {
            if(device==null || device.BluetoothAddress.ToString("x12")!=address)
                throw new InvalidOperationException("Windows could not open the selected BLE device");
            var services=await device.GetGattServicesForUuidAsync(Nus,BluetoothCacheMode.Uncached);
            if(services.Status!=GattCommunicationStatus.Success || services.Services.Count!=1) {
                foreach(var unused in services.Services) unused.Dispose();
                throw new InvalidOperationException("Nordic UART service unavailable");
            }
            using(var service=services.Services[0])
            using(var session=await GattSession.FromDeviceIdAsync(device.BluetoothDeviceId)) {
                if(session==null)throw new InvalidOperationException("Windows could not negotiate a GATT session");
                var write=await Characteristic(service,Rx);
                var notify=await Characteristic(service,Tx);
                var props=write.CharacteristicProperties;
                var option=(props & GattCharacteristicProperties.Write)!=0 ? GattWriteOption.WriteWithResponse : GattWriteOption.WriteWithoutResponse;
                if((props & (GattCharacteristicProperties.Write | GattCharacteristicProperties.WriteWithoutResponse))==0)
                    throw new InvalidOperationException("Companion RX characteristic cannot be written");
                var disconnected=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                device.ConnectionStatusChanged+=delegate(BluetoothLEDevice d, object _) {
                    if(d.ConnectionStatus==BluetoothConnectionStatus.Disconnected) disconnected.TrySetResult(true);
                };
                notify.ValueChanged+=delegate(GattCharacteristic c,GattValueChangedEventArgs eventArgs) {
                    using(var data=DataReader.FromBuffer(eventArgs.CharacteristicValue)) {
                        uint size=data.UnconsumedBufferLength;
                        if(size==0 || size>1024) {disconnected.TrySetResult(true);return;}
                        var bytes=new byte[size]; data.ReadBytes(bytes);
                        Emit("RX "+Convert.ToBase64String(bytes));
                    }
                };
                var status=await notify.WriteClientCharacteristicConfigurationDescriptorAsync(GattClientCharacteristicConfigurationDescriptorValue.Notify);
                if(status!=GattCommunicationStatus.Success) throw new InvalidOperationException("Cannot subscribe to companion notifications");
                Emit("READY");
                while(!disconnected.Task.IsCompleted) {
                    var read=Task.Run(()=>Console.ReadLine());
                    if(await Task.WhenAny(read,disconnected.Task)!=read) break;
                    string line=await read;
                    if(line==null || line=="CLOSE") return;
                    if(!line.StartsWith("WRITE ",StringComparison.Ordinal) || line.Length>1400)
                        throw new InvalidOperationException("Invalid station BLE command");
                    var bytes=Convert.FromBase64String(line.Substring(6));
                    if(bytes.Length<1 || bytes.Length>1024) throw new InvalidOperationException("Invalid companion frame");
                    // A MeshCore frame occupies exactly one characteristic value. Splitting it
                    // across ATT writes would turn its continuation into another command.
                    if(bytes.Length>session.MaxPduSize-3) throw new InvalidOperationException("Companion frame exceeds the negotiated Bluetooth MTU");
                    using(var writer=new DataWriter()) {
                        writer.WriteBytes(bytes);
                        status=await write.WriteValueAsync(writer.DetachBuffer(),option);
                    }
                    if(status!=GattCommunicationStatus.Success) throw new InvalidOperationException("Bluetooth write failed: "+status);
                }
                throw new InvalidOperationException("Bluetooth companion disconnected");
            }
        }
    }

    [MTAThread]
    public static int Main(string[] args) {
        try {
            Console.OutputEncoding=new UTF8Encoding(false);
            if(args.Length==1 && args[0]=="version") {Emit("meshcord-ble 1");return 0;}
            if(args.Length==1 && args[0]=="scan") Scan().GetAwaiter().GetResult();
            else if(args.Length==2 && args[0]=="pair") Pair(Address(args[1])).GetAwaiter().GetResult();
            else if(args.Length==2 && args[0]=="connect") {
                string address=Address(args[1]);
                bool created;
                using(var owner=new Mutex(true,@"Local\MeshcordStationBle-"+address,out created)) {
                    if(!created)throw new InvalidOperationException("Another station owns this BLE companion");
                    try {Connect(address).GetAwaiter().GetResult();}
                    finally {owner.ReleaseMutex();}
                }
            }
            else throw new ArgumentException("Expected version, scan, pair or connect");
            return 0;
        } catch(Exception error) {Console.Error.WriteLine(error.Message);return 1;}
    }
}
