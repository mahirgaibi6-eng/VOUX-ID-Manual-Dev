export type NativeApp = {
  id: string;
  name: string;
  subtitle: string;
  description?: string;
  packageName: string;
  alternatePackageName?: string;
  component?: string;
  icon: string;
  downloadUrl?: string;
  note?: string;
  status?: 'legacy';
};

type AndroidAppSection = {
  title: string;
  description?: string;
  apps: readonly NativeApp[];
};

export const androidAppSections: readonly AndroidAppSection[] = [
  {
    title: 'Terminal & SSH',
    apps: [
      {
        id: 'termux', name: 'Termux', subtitle: 'Android terminal',
        description: 'Open the installed Termux app and use its real Android terminal and packages.',
        packageName: 'com.termux', component: 'com.termux/com.termux.app.TermuxActivity',
        icon: '/app-icons/termux.png', downloadUrl: 'https://f-droid.org/en/packages/com.termux/',
        note: 'Termux downloads its base packages on first launch.',
      },
      {
        id: 'connectbot', name: 'ConnectBot', subtitle: 'SSH client',
        packageName: 'org.connectbot', icon: '/app-icons/connectbot.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.connectbot/',
      },
      {
        id: 'termius', name: 'Termius', subtitle: 'SSH and SFTP client',
        packageName: 'com.server.auditor.ssh.client', icon: '/app-icons/termius.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.server.auditor.ssh.client',
      },
    ],
  },
  {
    title: 'Linux & development',
    apps: [
      {
        id: 'termux-x11', name: 'Termux:X11', subtitle: 'X11 display server for Termux',
        packageName: 'com.termux.x11', icon: '/app-icons/termux-x11.png',
        downloadUrl: 'https://github.com/termux/termux-x11/releases',
      },
      {
        id: 'userland', name: 'UserLAnd · Linux on Android', subtitle: 'Android Linux environment',
        description: 'Open the installed UserLAnd app to use its real Linux setup on Android.',
        packageName: 'tech.ula', component: 'tech.ula/tech.ula.MainActivity',
        icon: '/app-icons/userland.png', downloadUrl: 'https://f-droid.org/en/packages/tech.ula/',
        note: 'Starting a Linux distribution for the first time may download its filesystem and required assets.',
      },
      {
        id: 'anlinux', name: 'AnLinux', subtitle: 'Linux distributions for Android',
        packageName: 'exa.lnx.a', icon: '/app-icons/anlinux.png',
        downloadUrl: 'https://f-droid.org/en/packages/exa.lnx.a/',
      },
      {
        id: 'linux-deploy', name: 'Linux Deploy', subtitle: 'Linux installation and management',
        packageName: 'ru.meefik.linuxdeploy', icon: '/app-icons/linux-deploy.png',
        downloadUrl: 'https://github.com/meefik/linuxdeploy/releases',
      },
      {
        id: 'termux-api', name: 'Termux:API', subtitle: 'Android features for Termux scripts',
        packageName: 'com.termux.api', icon: '/app-icons/termux-api.svg',
        downloadUrl: 'https://f-droid.org/en/packages/com.termux.api/',
      },
      {
        id: 'termux-boot', name: 'Termux:Boot', subtitle: 'Run Termux scripts when Android starts',
        packageName: 'com.termux.boot', icon: '/app-icons/termux-boot.svg',
        downloadUrl: 'https://f-droid.org/en/packages/com.termux.boot/',
      },
      {
        id: 'termux-widget', name: 'Termux:Widget', subtitle: 'Home-screen shortcuts for Termux commands',
        packageName: 'com.termux.widget', icon: '/app-icons/termux-widget.svg',
        downloadUrl: 'https://f-droid.org/en/packages/com.termux.widget/',
      },
      {
        id: 'acode', name: 'Acode', subtitle: 'Code editor for Android',
        packageName: 'com.foxdebug.acode', alternatePackageName: 'com.foxdebug.acodefree', icon: '/app-icons/acode.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.foxdebug.acode/',
      },
      {
        id: 'pydroid-3', name: 'Pydroid 3', subtitle: 'Python IDE for Android',
        packageName: 'ru.iiec.pydroid3', icon: '/app-icons/pydroid-3.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=ru.iiec.pydroid3',
      },
    ],
  },
  {
    title: 'Remote desktop & computer integration',
    apps: [
      {
        id: 'windows-app', name: 'Windows App', subtitle: 'Microsoft remote desktop client',
        packageName: 'com.microsoft.rdc.androidx', icon: '/app-icons/windows-app.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.microsoft.rdc.androidx',
      },
      {
        id: 'rustdesk', name: 'RustDesk', subtitle: 'Remote access to Windows, macOS and Linux',
        packageName: 'com.carriez.flutter_hbb', icon: '/app-icons/rustdesk.png',
        downloadUrl: 'https://github.com/rustdesk/rustdesk/releases',
      },
      {
        id: 'avnc', name: 'AVNC', subtitle: 'VNC remote desktop client',
        packageName: 'com.gaurav.avnc', icon: '/app-icons/avnc.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.gaurav.avnc/',
      },
      {
        id: 'bvnc', name: 'bVNC', subtitle: 'VNC remote desktop client',
        packageName: 'com.iiordanov.freebVNC', icon: '/app-icons/bvnc.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.iiordanov.freebVNC',
      },
      {
        id: 'kde-connect', name: 'KDE Connect', subtitle: 'Phone and desktop integration',
        packageName: 'org.kde.kdeconnect_tp', icon: '/app-icons/kde-connect.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.kde.kdeconnect_tp/',
      },
    ],
  },
  {
    title: 'Windows & DOS emulation',
    apps: [
      {
        id: 'winlator', name: 'Winlator', subtitle: 'Windows app runtime for Android',
        packageName: 'com.winlator', icon: '/app-icons/winlator.png',
        downloadUrl: 'https://github.com/brunodev85/winlator/releases',
      },
      {
        id: 'limbo', name: 'Limbo x86 PC Emulator', subtitle: 'x86 PC emulation',
        packageName: 'com.limbo.emu.main', icon: '/app-icons/limbo.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.limbo.emu.main/',
      },
      {
        id: 'magic-dosbox', name: 'Magic DOSBox', subtitle: 'DOS emulator for Android',
        packageName: 'bruenor.magicbox.free', icon: '/app-icons/magic-dosbox.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=bruenor.magicbox.free',
      },
      {
        id: 'exagear-gold', name: 'ExaGear Gold · Windows Emulator', subtitle: 'Legacy Android emulator',
        description: 'Try to open the original ExaGear Gold app if it is already installed on this device.',
        packageName: 'com.EXAGEAR.Windowsemulator_app',
        icon: '/app-icons/exagear-gold.webp',
        note: 'Requires an existing ExaGear Gold installation.', status: 'legacy',
      },
    ],
  },
  {
    title: 'Open-source app stores & updates',
    apps: [
      {
        id: 'f-droid', name: 'F-Droid', subtitle: 'Open-source Android app store',
        description: 'Browse, install, and update free and open-source Android apps.',
        packageName: 'org.fdroid.fdroid',
        icon: '/app-icons/f-droid.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.fdroid.fdroid/',
        note: 'Complete installation on Android, then return here to open F-Droid.',
      },
      {
        id: 'droid-ify', name: 'Droid-ify', subtitle: 'F-Droid repository client',
        packageName: 'com.looker.droidify', icon: '/app-icons/droid-ify.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.looker.droidify/',
      },
      {
        id: 'neo-store', name: 'Neo Store', subtitle: 'F-Droid repository client',
        packageName: 'com.machiav3lli.fdroid', icon: '/app-icons/neo-store.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.machiav3lli.fdroid/',
      },
      {
        id: 'obtainium', name: 'Obtainium', subtitle: 'App updates from release sources',
        packageName: 'dev.imranr.obtainium', icon: '/app-icons/obtainium.png',
        downloadUrl: 'https://github.com/ImranR98/Obtainium/releases',
      },
    ],
  },
  {
    title: 'Shell utilities',
    apps: [
      {
        id: 'another-term', name: 'Another Term', subtitle: 'Local terminal and SSH sessions',
        packageName: 'green_green_avk.anotherterm.redist', icon: '/app-icons/another-term.png',
        alternatePackageName: 'green_green_avk.anotherterm',
        downloadUrl: 'https://github.com/green-green-avk/AnotherTerm/releases',
      },
      {
        id: 'termone-plus', name: 'TermOne Plus', subtitle: 'Local command-line shell',
        packageName: 'com.termoneplus', icon: '/app-icons/termone-plus.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.termoneplus/',
      },
      {
        id: 'termnook', name: 'Termnook', subtitle: 'SSH terminal for remote computers',
        packageName: 'io.gjessing.termnook', icon: '/app-icons/termnook.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=io.gjessing.termnook',
      },
      {
        id: 'sshdroid-client', name: 'SSHdroid: SSH Terminal', subtitle: 'SSH sessions for remote computers',
        packageName: 'com.nulltolife.sshdroid', icon: '/app-icons/sshdroid-client.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.nulltolife.sshdroid',
      },
      {
        id: 'qute', name: 'Qute', subtitle: 'Local command-line shell',
        packageName: 'com.ddm.qute', icon: '/app-icons/qute.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.ddm.qute',
      },
      {
        id: 'termrover', name: 'TermRover', subtitle: 'Remote SSH and Mosh sessions',
        packageName: 'sh.termrover.app', icon: '/app-icons/termrover.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=sh.termrover.app',
      },
      {
        id: 'xcasca', name: 'Xcasca', subtitle: 'SSH client for workstations and servers',
        packageName: 'com.netsarang.xcasca', icon: '/app-icons/xcasca.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.netsarang.xcasca',
      },
      {
        id: 'mobile-ssh', name: 'Mobile SSH', subtitle: 'SSH terminal for remote computers',
        packageName: 'mobileSSH.feng.gao', icon: '/app-icons/mobile-ssh.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=mobileSSH.feng.gao',
      },
      {
        id: 'simplessh', name: 'SimpleSSHD', subtitle: 'SSH server for connecting from a computer',
        packageName: 'org.galexander.sshd', icon: '/app-icons/simplessh.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.galexander.sshd/',
      },
      {
        id: 'ssh-button', name: 'SSH Button', subtitle: 'Shortcuts to commands on remote SSH hosts',
        packageName: 'com.pd7l.sshbutton', icon: '/app-icons/ssh-button.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.pd7l.sshbutton',
      },
    ],
  },
  {
    title: 'Android debugging & packages',
    apps: [
      {
        id: 'ashell-you', name: 'aShell You', subtitle: 'Run Android debugging commands from your phone',
        packageName: 'in.sunilpaulmathew.ashell', icon: '/app-icons/ashell-you.png',
        downloadUrl: 'https://f-droid.org/en/packages/in.sunilpaulmathew.ashell/',
      },
      {
        id: 'app-manager', name: 'App Manager', subtitle: 'Inspect Android packages and manifests',
        packageName: 'io.github.muntashirakon.AppManager', icon: '/app-icons/app-manager.png',
        downloadUrl: 'https://f-droid.org/en/packages/io.github.muntashirakon.AppManager/',
      },
      {
        id: 'apk-explorer', name: 'APK Explorer & Editor', subtitle: 'Inspect Android package contents',
        packageName: 'com.apk.editor', icon: '/app-icons/apk-explorer.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.apk.editor/',
      },
      {
        id: 'shizuku', name: 'Shizuku', subtitle: 'ADB-backed Android developer tools',
        packageName: 'moe.shizuku.privileged.api', icon: '/app-icons/shizuku.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=moe.shizuku.privileged.api',
      },
      {
        id: 'ladb', name: 'LADB', subtitle: 'Local ADB shell for development',
        packageName: 'com.draco.ladb', icon: '/app-icons/ladb.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.draco.ladb',
      },
      {
        id: 'bugjaeger', name: 'Bugjaeger', subtitle: 'ADB tools for Android development',
        packageName: 'eu.sisik.hackendebug', icon: '/app-icons/bugjaeger.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=eu.sisik.hackendebug',
      },
      {
        id: 'libchecker', name: 'LibChecker', subtitle: 'Inspect app libraries and architectures',
        packageName: 'com.absinthe.libchecker', icon: '/app-icons/libchecker.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.absinthe.libchecker/',
      },
      {
        id: 'logfox', name: 'LogFox', subtitle: 'Read and filter Android logs',
        packageName: 'com.f0x1d.logfox', icon: '/app-icons/logfox.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.f0x1d.logfox/',
      },
      {
        id: 'inure', name: 'Inure', subtitle: 'Inspect installed Android packages',
        packageName: 'app.simple.inure', icon: '/app-icons/inure.png',
        downloadUrl: 'https://f-droid.org/en/packages/app.simple.inure/',
      },
      {
        id: 'package-manager', name: 'Package Manager', subtitle: 'Inspect and manage Android packages',
        packageName: 'com.smartpack.packagemanager', icon: '/app-icons/package-manager.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.smartpack.packagemanager/',
      },
    ],
  },
  {
    title: 'Private networking',
    apps: [
      {
        id: 'tailscale', name: 'Tailscale', subtitle: 'Connect to computers on your private network',
        packageName: 'com.tailscale.ipn', icon: '/app-icons/tailscale.png',
        downloadUrl: 'https://tailscale.com/download/android',
      },
      {
        id: 'openvpn', name: 'OpenVPN for Android', subtitle: 'Connect to a configured OpenVPN network',
        packageName: 'de.blinkt.openvpn', icon: '/app-icons/openvpn.png',
        downloadUrl: 'https://f-droid.org/en/packages/de.blinkt.openvpn/',
      },
      {
        id: 'wireguard', name: 'WireGuard', subtitle: 'Connect to a configured WireGuard network',
        packageName: 'com.wireguard.android', icon: '/app-icons/wireguard.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.wireguard.android',
      },
      {
        id: 'zerotier', name: 'ZeroTier One', subtitle: 'Connect to private virtual networks',
        packageName: 'com.zerotier.one', icon: '/app-icons/zerotier.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.zerotier.one',
      },
      {
        id: 'netbird', name: 'NetBird', subtitle: 'Reach workstations over a private network',
        packageName: 'io.netbird.client', icon: '/app-icons/netbird.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=io.netbird.client',
      },
      {
        id: 'nebula', name: 'Mobile Nebula', subtitle: 'Connect to a configured Nebula network',
        packageName: 'net.defined.mobile_nebula', icon: '/app-icons/nebula.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=net.defined.mobile_nebula',
      },
      {
        id: 'strongswan', name: 'strongSwan VPN Client', subtitle: 'Connect to an IKEv2 network',
        packageName: 'org.strongswan.android', icon: '/app-icons/strongswan.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.strongswan.android/',
      },
      {
        id: 'rethinkdns', name: 'RethinkDNS', subtitle: 'Manage per-app network access',
        packageName: 'com.celzero.bravedns', icon: '/app-icons/rethinkdns.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.celzero.bravedns/',
      },
      {
        id: 'netguard', name: 'NetGuard', subtitle: 'Manage per-app network connections',
        packageName: 'eu.faircode.netguard', icon: '/app-icons/netguard.png',
        downloadUrl: 'https://f-droid.org/en/packages/eu.faircode.netguard/',
      },
      {
        id: 'wg-tunnel', name: 'WG Tunnel', subtitle: 'Manage WireGuard tunnels',
        packageName: 'com.zaneschepke.wireguardautotunnel', icon: '/app-icons/wg-tunnel.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.zaneschepke.wireguardautotunnel',
      },
    ],
  },
  {
    title: 'Computer file transfer & sync',
    apps: [
      {
        id: 'localsend', name: 'LocalSend', subtitle: 'Transfer files between Android and computers on the same network',
        packageName: 'org.localsend.localsend_app', icon: '/app-icons/localsend.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.localsend.localsend_app/',
      },
      {
        id: 'nextcloud', name: 'Nextcloud', subtitle: 'Access files from your Nextcloud server',
        packageName: 'com.nextcloud.client', icon: '/app-icons/nextcloud.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.nextcloud.client/',
      },
      {
        id: 'syncthing-fork', name: 'Syncthing-Fork', subtitle: 'Sync folders directly with computers',
        packageName: 'com.github.catfriend1.syncthingandroid', icon: '/app-icons/syncthing-fork.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.github.catfriend1.syncthingandroid',
      },
      {
        id: 'material-files', name: 'Material Files', subtitle: 'Browse SMB and SFTP shares',
        packageName: 'me.zhanghai.android.files', icon: '/app-icons/material-files.png',
        downloadUrl: 'https://f-droid.org/en/packages/me.zhanghai.android.files/',
      },
      {
        id: 'foldersync', name: 'FolderSync', subtitle: 'Sync folders with servers and computers',
        packageName: 'dk.tacit.android.foldersync.lite', icon: '/app-icons/foldersync.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=dk.tacit.android.foldersync.lite',
      },
      {
        id: 'round-sync', name: 'Round Sync', subtitle: 'Sync files using rclone',
        packageName: 'de.felixnuesse.extract', icon: '/app-icons/round-sync.png',
        downloadUrl: 'https://f-droid.org/en/packages/de.felixnuesse.extract/',
      },
      {
        id: 'prim-ftpd', name: 'primitive ftpd', subtitle: 'Transfer files from a computer via SFTP',
        packageName: 'org.primftpd', icon: '/app-icons/prim-ftpd.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.primftpd/',
      },
      {
        id: 'cx-explorer', name: 'Cx File Explorer', subtitle: 'Browse network shares and remote folders',
        packageName: 'com.cxinventor.file.explorer', icon: '/app-icons/cx-explorer.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.cxinventor.file.explorer',
      },
      {
        id: 'andftp', name: 'AndFTP', subtitle: 'Transfer files over FTP or SFTP',
        packageName: 'lysesoft.andftp', icon: '/app-icons/andftp.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=lysesoft.andftp',
      },
      {
        id: 'total-commander', name: 'Total Commander', subtitle: 'Dual-pane file management and transfer plugins',
        packageName: 'com.ghisler.android.TotalCommander', icon: '/app-icons/total-commander.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.ghisler.android.TotalCommander',
      },
    ],
  },
  {
    title: 'Desktop creative & document tools',
    apps: [
      {
        id: 'krita', name: 'Krita', subtitle: 'Desktop digital painting on Android tablets',
        packageName: 'org.krita', icon: '/app-icons/krita.webp',
        downloadUrl: 'https://play.google.com/store/apps/details?id=org.krita',
      },
      {
        id: 'libreoffice-viewer', name: 'LibreOffice Viewer', subtitle: 'View OpenDocument and Microsoft Office files',
        packageName: 'org.documentfoundation.libreoffice', icon: '/app-icons/libreoffice-viewer.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.documentfoundation.libreoffice/',
      },
      {
        id: 'collabora-office', name: 'Collabora Office', subtitle: 'Edit office files with the LibreOffice engine',
        packageName: 'com.collabora.libreoffice', icon: '/app-icons/collabora-office.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.collabora.libreoffice',
      },
      {
        id: 'onlyoffice', name: 'ONLYOFFICE Documents', subtitle: 'Edit documents, spreadsheets and presentations',
        packageName: 'com.onlyoffice.documents', icon: '/app-icons/onlyoffice.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.onlyoffice.documents',
      },
      {
        id: 'autocad', name: 'AutoCAD', subtitle: 'View and edit DWG drawings',
        packageName: 'com.autodesk.autocadws', icon: '/app-icons/autocad.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.autodesk.autocadws',
      },
      {
        id: 'onshape', name: 'Onshape', subtitle: 'Parametric CAD and 3D assemblies',
        packageName: 'com.onshape.app', icon: '/app-icons/onshape.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.onshape.app',
      },
      {
        id: 'dwg-fastview', name: 'DWG FastView', subtitle: 'View and annotate CAD drawings',
        packageName: 'com.gstarmc.android', icon: '/app-icons/dwg-fastview.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.gstarmc.android',
      },
      {
        id: 'geogebra', name: 'GeoGebra Calculator Suite', subtitle: 'Graphing and geometry from the desktop suite',
        packageName: 'org.geogebra.android.calculator.suite', icon: '/app-icons/geogebra.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=org.geogebra.android.calculator.suite',
      },
      {
        id: 'fusion', name: 'Autodesk Fusion', subtitle: 'Review and collaborate on desktop CAD projects',
        packageName: 'com.autodesk.fusion', icon: '/app-icons/fusion.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.autodesk.fusion',
      },
      {
        id: 'squid', name: 'Squid', subtitle: 'Annotate PDFs with a stylus',
        packageName: 'com.steadfastinnovation.android.projectpapyrus', icon: '/app-icons/squid.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.steadfastinnovation.android.projectpapyrus',
      },
    ],
  },
  {
    title: 'Remote desktop & PC streaming',
    apps: [
      {
        id: 'anydesk', name: 'AnyDesk', subtitle: 'Remote access to desktop computers',
        packageName: 'com.anydesk.anydeskandroid', icon: '/app-icons/anydesk.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.anydesk.anydeskandroid',
      },
      {
        id: 'teamviewer', name: 'TeamViewer Remote Control', subtitle: 'Connect to workstations for remote support',
        packageName: 'com.teamviewer.teamviewer.market.mobile', icon: '/app-icons/teamviewer.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.teamviewer.teamviewer.market.mobile',
      },
      {
        id: 'realvnc', name: 'RealVNC Viewer', subtitle: 'Connect to a configured VNC desktop',
        packageName: 'com.realvnc.viewer.android', icon: '/app-icons/realvnc.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.realvnc.viewer.android',
      },
      {
        id: 'nomachine', name: 'NoMachine', subtitle: 'Access desktops through a NoMachine server',
        packageName: 'com.nomachine.nxplayer', icon: '/app-icons/nomachine.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.nomachine.nxplayer',
      },
      {
        id: 'splashtop', name: 'Splashtop Business', subtitle: 'Access managed work computers',
        packageName: 'com.splashtop.remote.business', icon: '/app-icons/splashtop.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.splashtop.remote.business',
      },
      {
        id: 'moonlight', name: 'Moonlight', subtitle: 'Stream a PC desktop or game over the network',
        packageName: 'com.limelight', icon: '/app-icons/moonlight.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.limelight/',
      },
      {
        id: 'steam-link', name: 'Steam Link', subtitle: 'Stream games from a computer running Steam',
        packageName: 'com.valvesoftware.steamlink', icon: '/app-icons/steam-link.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.valvesoftware.steamlink',
      },
      {
        id: 'parsec', name: 'Parsec', subtitle: 'Stream and control a remote computer',
        packageName: 'tv.parsec.client', icon: '/app-icons/parsec.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=tv.parsec.client',
      },
      {
        id: 'spacedesk', name: 'spacedesk', subtitle: 'Use Android as a second display for Windows',
        packageName: 'ph.spacedesk.beta', icon: '/app-icons/spacedesk.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=ph.spacedesk.beta',
      },
      {
        id: 'superdisplay', name: 'SuperDisplay', subtitle: 'Use Android as a pen display for Windows',
        packageName: 'com.kelocube.mirrorclient', icon: '/app-icons/superdisplay.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.kelocube.mirrorclient',
      },
    ],
  },
  {
    title: 'Console & handheld emulation',
    apps: [
      {
        id: 'retroarch', name: 'RetroArch', subtitle: 'Run retro console emulator cores',
        packageName: 'com.retroarch', icon: '/app-icons/retroarch.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.retroarch/',
      },
      {
        id: 'ppsspp', name: 'PPSSPP', subtitle: 'Play PSP software through emulation',
        packageName: 'org.ppsspp.ppsspp', icon: '/app-icons/ppsspp.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.ppsspp.ppsspp/',
      },
      {
        id: 'dolphin', name: 'Dolphin Emulator', subtitle: 'Emulate GameCube and Wii systems',
        packageName: 'org.dolphinemu.dolphinemu', icon: '/app-icons/dolphin.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.dolphinemu.dolphinemu/',
      },
      {
        id: 'duckstation', name: 'DuckStation', subtitle: 'Emulate the original PlayStation',
        packageName: 'com.github.stenzek.duckstation', icon: '/app-icons/duckstation.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.github.stenzek.duckstation',
      },
      {
        id: 'melon-ds', name: 'melonDS', subtitle: 'Emulate Nintendo DS hardware',
        packageName: 'me.magnum.melonds', icon: '/app-icons/melon-ds.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=me.magnum.melonds',
      },
      {
        id: 'redream', name: 'redream', subtitle: 'Emulate Dreamcast hardware',
        packageName: 'io.recompiled.redream', icon: '/app-icons/redream.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=io.recompiled.redream',
      },
      {
        id: 'scummvm', name: 'ScummVM', subtitle: 'Run supported classic computer adventure games',
        packageName: 'org.scummvm.scummvm', icon: '/app-icons/scummvm.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=org.scummvm.scummvm',
      },
      {
        id: 'snes9x-ex', name: 'Snes9x EX+', subtitle: 'Emulate Super Nintendo hardware',
        packageName: 'com.explusalpha.Snes9xPlus', icon: '/app-icons/snes9x-ex.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.explusalpha.Snes9xPlus',
      },
      {
        id: 'm64plus-fz', name: 'M64Plus FZ', subtitle: 'Emulate Nintendo 64 hardware',
        packageName: 'org.mupen64plusae.v3.fzurita', icon: '/app-icons/m64plus-fz.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=org.mupen64plusae.v3.fzurita',
      },
      {
        id: 'flycast', name: 'Flycast', subtitle: 'Emulate Dreamcast and arcade hardware',
        packageName: 'com.flycast.emulator', icon: '/app-icons/flycast.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.flycast.emulator',
      },
    ],
  },
  {
    title: 'Code editors & development',
    apps: [
      {
        id: 'code-editor', name: 'Code Editor by Rhythm Software', subtitle: 'Edit source code with syntax highlighting',
        packageName: 'com.rhmsoft.code', icon: '/app-icons/code-editor.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.rhmsoft.code',
      },
      {
        id: 'webcode', name: 'WebCode', subtitle: 'Edit and preview HTML, CSS and JavaScript',
        packageName: 'com.qamar.ide.web', icon: '/app-icons/webcode.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.qamar.ide.web',
      },
      {
        id: 'jvdroid', name: 'Jvdroid', subtitle: 'Build and run local Java programs',
        packageName: 'ru.iiec.jvdroid', icon: '/app-icons/jvdroid.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=ru.iiec.jvdroid',
      },
      {
        id: 'cxxdroid', name: 'Cxxdroid', subtitle: 'Compile and run local C and C++ code',
        packageName: 'ru.iiec.cxxdroid', icon: '/app-icons/cxxdroid.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=ru.iiec.cxxdroid',
      },
      {
        id: 'droidscript', name: 'DroidScript', subtitle: 'Build and test JavaScript apps',
        packageName: 'com.smartphoneremote.androidscriptfree', icon: '/app-icons/droidscript.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.smartphoneremote.androidscriptfree',
      },
      {
        id: 'arduino-droid', name: 'ArduinoDroid', subtitle: 'Compile and upload Arduino sketches',
        packageName: 'name.antonsmirnov.android.arduinodroid2', icon: '/app-icons/arduino-droid.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=name.antonsmirnov.android.arduinodroid2',
      },
      {
        id: 'gitnex', name: 'GitNex', subtitle: 'Manage repositories on a Forgejo or Gitea server',
        packageName: 'org.mian.gitnex', icon: '/app-icons/gitnex.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.mian.gitnex/',
      },
      {
        id: 'mgit', name: 'MGit', subtitle: 'Clone and manage Git repositories on Android',
        packageName: 'com.manichord.mgit', icon: '/app-icons/mgit.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.manichord.mgit/',
      },
      {
        id: 'codeassist', name: 'CodeAssist', subtitle: 'Edit and build Android projects',
        packageName: 'com.tyron.code', icon: '/app-icons/codeassist.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.tyron.code',
      },
      {
        id: 'http-request-shortcuts', name: 'HTTP Request Shortcuts', subtitle: 'Compose and test HTTP requests',
        packageName: 'ch.rmy.android.http_shortcuts', icon: '/app-icons/http-request-shortcuts.png',
        downloadUrl: 'https://f-droid.org/en/packages/ch.rmy.android.http_shortcuts/',
      },
    ],
  },
  {
    title: 'Self-hosted service clients',
    apps: [
      {
        id: 'home-assistant', name: 'Home Assistant', subtitle: 'Control a self-hosted Home Assistant server',
        packageName: 'io.homeassistant.companion.android', icon: '/app-icons/home-assistant.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=io.homeassistant.companion.android',
      },
      {
        id: 'openhab', name: 'openHAB', subtitle: 'Connect to an openHAB automation server',
        packageName: 'org.openhab.habdroid', icon: '/app-icons/openhab.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.openhab.habdroid/',
      },
      {
        id: 'jellyfin', name: 'Jellyfin', subtitle: 'Browse media from your Jellyfin server',
        packageName: 'org.jellyfin.mobile', icon: '/app-icons/jellyfin.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.jellyfin.mobile/',
      },
      {
        id: 'finamp', name: 'Finamp', subtitle: 'Play music from a Jellyfin server',
        packageName: 'com.unicornsonlsd.finamp', icon: '/app-icons/finamp.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.unicornsonlsd.finamp/',
      },
      {
        id: 'immich', name: 'Immich', subtitle: 'Manage photos on a self-hosted Immich server',
        packageName: 'app.alextran.immich', icon: '/app-icons/immich.png',
        downloadUrl: 'https://f-droid.org/en/packages/app.alextran.immich/',
      },
      {
        id: 'paperless-mobile', name: 'Paperless Mobile', subtitle: 'Browse a Paperless-ngx document archive',
        packageName: 'de.astubenbord.paperless_mobile', icon: '/app-icons/paperless-mobile.png',
        downloadUrl: 'https://f-droid.org/en/packages/de.astubenbord.paperless_mobile/',
      },
      {
        id: 'ntfy', name: 'ntfy', subtitle: 'Receive notifications from an ntfy server',
        packageName: 'io.heckel.ntfy', icon: '/app-icons/ntfy.png',
        downloadUrl: 'https://f-droid.org/en/packages/io.heckel.ntfy/',
      },
      {
        id: 'gotify', name: 'Gotify', subtitle: 'Receive messages from a Gotify server',
        packageName: 'com.github.gotify', icon: '/app-icons/gotify.png',
        downloadUrl: 'https://f-droid.org/en/packages/com.github.gotify/',
      },
      {
        id: 'lissen', name: 'Lissen', subtitle: 'Listen to audiobooks from an Audiobookshelf server',
        packageName: 'org.grakovne.lissen', icon: '/app-icons/lissen.png',
        downloadUrl: 'https://f-droid.org/en/packages/org.grakovne.lissen/',
      },
      {
        id: 'ultrasonic', name: 'Ultrasonic', subtitle: 'Play music from a Subsonic-compatible server',
        packageName: 'org.moire.ultrasonic', icon: '/app-icons/ultrasonic.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=org.moire.ultrasonic',
      },
    ],
  },
  {
    title: 'Engineering & scientific tools',
    apps: [
      {
        id: 'qfield', name: 'QField', subtitle: 'Edit field data from QGIS projects',
        packageName: 'ch.opengis.qfield', icon: '/app-icons/qfield.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=ch.opengis.qfield',
      },
      {
        id: 'mergin-maps', name: 'Mergin Maps', subtitle: 'Collect and sync QGIS field data',
        packageName: 'uk.co.lutraconsulting', icon: '/app-icons/mergin-maps.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=uk.co.lutraconsulting',
      },
      {
        id: 'phyphox', name: 'phyphox', subtitle: 'Collect and export phone sensor measurements',
        packageName: 'de.rwth_aachen.phyphox', icon: '/app-icons/phyphox.png',
        downloadUrl: 'https://f-droid.org/en/packages/de.rwth_aachen.phyphox/',
      },
      {
        id: 'stellarium', name: 'Stellarium Mobile', subtitle: 'Plan and explore astronomical observations',
        packageName: 'com.noctuasoftware.stellarium_free', icon: '/app-icons/stellarium.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.noctuasoftware.stellarium_free',
      },
      {
        id: 'everycircuit', name: 'EveryCircuit', subtitle: 'Design and simulate electronic circuits',
        packageName: 'com.everycircuit.free', icon: '/app-icons/everycircuit.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.everycircuit.free',
      },
      {
        id: 'droid-tesla', name: 'Droid Tesla', subtitle: 'Simulate analog and digital circuits',
        packageName: 'org.vlada.droidtesla', icon: '/app-icons/droid-tesla.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=org.vlada.droidtesla',
      },
      {
        id: 'logic-circuit-simulator', name: 'Logic Circuit Simulator Pro', subtitle: 'Build and test digital logic circuits',
        packageName: 'com.duracodefactory.logiccircuitsimulatorpro', icon: '/app-icons/logic-circuit-simulator.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=com.duracodefactory.logiccircuitsimulatorpro',
      },
      {
        id: 'serial-usb-terminal', name: 'Serial USB Terminal', subtitle: 'Read and send data on USB serial devices',
        packageName: 'de.kai_morich.serial_usb_terminal', icon: '/app-icons/serial-usb-terminal.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=de.kai_morich.serial_usb_terminal',
      },
      {
        id: 'connectivity-nrf', name: 'nRF Connect', subtitle: 'Inspect and test Bluetooth LE devices',
        packageName: 'no.nordicsemi.android.mcp', icon: '/app-icons/connectivity-nrf.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=no.nordicsemi.android.mcp',
      },
      {
        id: 'electrodoc', name: 'Electrodoc', subtitle: 'Calculate and reference electronic components',
        packageName: 'it.android.demi.elettronica', icon: '/app-icons/electrodoc.png',
        downloadUrl: 'https://play.google.com/store/apps/details?id=it.android.demi.elettronica',
      },
    ],
  },
];

export const androidApps = androidAppSections.flatMap(({ apps }) => apps);
