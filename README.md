# ThunderWire desktop app

Team chat for one network (React + Electron). The servers are in the `thunderwire_backend` repository.

| What | How it travels |
| --- | --- |
| Sending a message | UCP, our own encrypted protocol over UDP |
| Sign-in, receiving, files, edit, delete, reactions, groups, search | HTTPS |
| Voice and video calls, screen sharing | WebRTC, directly between the two computers; only the set-up uses our server |

It has direct messages, channels, private groups, files up to 25 MB, pictures, voice messages, replies,
reactions, search, a live view of the UCP packets, online/typing/seen, profile photos, and calls between two people.
Calls need both computers in the same network. Group calls are not included.

## Use

1. Start the servers with `start-server.bat` in the backend.
2. Install `ThunderWire-Setup-1.4.0.exe` and open ThunderWire.
3. On another computer, choose **Change** under the sign-in form and enter the server address
   that the HTTPS server window shows.

The app remembers the server's identity at the first contact and refuses a different one.
Use **Forget its identity** only if the server was reinstalled.

## Develop

```
npm install
npm run dev          # pages with live reload, keep it running
npm run app:a        # first window
npm run app:b        # second window with its own account
npm run app:built    # without "npm run dev", like the installed app
npm run test:ucp     # all tests
npm run installer    # creates release/ThunderWire-Setup-<version>.exe
```
