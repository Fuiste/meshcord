# back up a companion identity

in **radios**, open **identity backups** on the connected companion and choose **back up this identity**. meshcord asks the firmware to export its identity, derives the public key from the export and checks it against the connected radio. firmware may disable export or import.

the station seals the identity file with windows current-user encryption. restoration requires the same windows user and station profile. the file lives in the profile’s `radio-identities` directory. the station database export contains conversation data and omits these separate sealed files. this backup covers the meshcore radio identity. channel configuration and messages have their own storage.

## restore after a reset

open **identity backups** on the registered device, choose a saved identity and select **inspect restore target**. compare the full current key and saved key. **restore selected identity** replaces the identity on that device and closes its radio session. select **connect** to resume under the restored key.

the station records the selected device and intended full key before sending the restore. if power or usb drops during the write, reconnect the same companion. meshcord checks the key it actually presents before updating its registration. repeating the original command id retrieves that result.

## cli

```sh
meshcord identity backup --radio <connected-key> --command-id backup-1
meshcord identity list
meshcord identity inspect <registered-device>
meshcord identity restore <registered-device> <saved-key> --radio <observed-current-key> --command-id restore-1
meshcord radio connect <registered-device>
```

the isolated windows fixture uses a synthetic key pair, a simulated factory reset and a lost write receipt. physical backup and restoration remain release qualification steps. [station fixture](../../src/main/station/identity.integration.test.ts) · [meshcore identity export and import](https://github.com/meshcore-dev/MeshCore/blob/main/examples/companion_radio/MyMesh.cpp)
