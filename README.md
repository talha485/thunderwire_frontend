# ThunderWire desktop app

One-to-one chat (React + Electron). Messages are sent with UCP, our own encrypted protocol over UDP.
Sign-in, the user list and received messages use HTTPS. The servers are in the `thunderwire_backend` repository.

## Use

1. Start the servers with `start-server.bat` in the backend.
2. Install `ThunderWire-Setup-1.0.0.exe` and open ThunderWire.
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
