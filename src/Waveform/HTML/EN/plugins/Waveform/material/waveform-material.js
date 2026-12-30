/**
  * Waveform: the track's waveform in place of the progress bar on the Material Skin "Now Playing" page
  * (as in Roon). Loaded by the custom.js block the Waveform plugin sets up.
 *
  * Material's bar (#pos-slider, component lms-progressbar) stays in place and works as before (clicking and
  * dragging seek: Material works out the position from clientX and the bar width); it only gets taller, its
  * color is hidden, and a canvas with the waveform is drawn over it. The waveform is asked from LMS
  * (["waveform","get","url:..."]) for local files and streams with a recorded waveform (VUMeter plugin);
  * until it is there, the bar is the same as before.
  * The thin bar at the bottom of the screen (.np-bar) is not touched. The track's dynamic range (when
  * measured) is added to the end of the format line (.np-tech, and .np-bar-tech in the bottom bar): "DR12",
  * with the album DR and the peak in dBFS in its tooltip.
  * Display (["waveform","display"], the settings of the plugin, the default for every browser):
  *   display  wave (bars from the middle) | bottom (skyline: bars from the bottom) | contour (filled outline) |
  *            strip (flat, as high as the space of the bar) | bar (Material's own bar, only the DR value is added)
  *   color    theme (Material's color) | loudness (the strength of the color follows the level) | heat (the
  *            level from blue through yellow to red) | dynamics (peak to RMS as a color: green = much dynamics,
  *            red = compressed); on the strip, theme = loudness. Loudness and heat use the track's own range.
  *   layers   rms | peakrms (the peaks lighter behind the RMS)      scale   lin | db (0 dBFS at the top, -60 at the bottom)
  *   height   normal | compact (the waveform does not grow upwards; the strip is always compact)
  *   hoverdb  the level in dB under the mouse or finger              livedb  the level at the play position in the format line
  *   barheight level (the height is the level) | crest (the height is the dynamics, peak to RMS, 0..24 dB)
  *   dynscale fixed (red at dynlow dB, green at dynhigh dB) | track | album (from the quiet 10% to the 90% of the
  *            track or album, ["waveform","get"] gives album_crest)      dynsmooth  0 | 1 | 3 | 6 seconds averaged
  *   silence  stretches of silence as a fine dotted line (no bars there)       loudest  a mark above the loudest moment (click it to go there)
  *   queuedr  the DR value of each track in the queue, before its length (["waveform","drs","track_ids:..."])
  *   browsedr the DR value of tracks on the browse pages (before the length), and the album DR (when every track
  *            is measured: "album_ids:...") after the title of an album's page and after the "Album: ..." line of its
  *            "More info" page; none on overviews (home rows, grids and lists of albums)
  * The DR tooltip also gives the average level of the track and of its album (when every track is measured).
  *   usestereo  take the waveform from the WaveformStereo plugin (["wavestereo","get"]) when it has measured the
  *            track: both channels at the file's own rate, so the peaks and the dynamics are right; else the one of
  *            this plugin (mono, 11 kHz). The form "stereo" draws the left channel up and the right one down,
  *            marked "L" and "R" at the start (lrlabels).
  *   chain    the signal chain (["waveform","chain"], Chain.pm): a mark after the DR value (✓ / ⚠) opens the overview
  *            of the file, LMS, SqueezeDSP, the stream, the player, the bridge and the receiver, with the warnings
  * Clicking the DR value opens a small menu to choose the form and the color for this browser (localStorage).
  * The levels are those of the file (mono, as the plugin measures it), not after volume or ReplayGain.
  * Everything is in one function.
 */
(function () {
    'use strict';

    var WAIT_MS = 200;
    var WAIT_LIMIT = 300;
    var TICK_MS = 250;
    var RETRY_FAST = 1000;     // the waveform is still being computed: the first 15 times every second (FLAC is done in 1-3 s)
    var RETRY_MS = 3000;       // ... then every 3 s (hi-res, DSD)
    var RETRY_LIMIT = 75;      // ... about 3.5 minutes in all
    var CACHE = 20;            // waveforms kept in memory
    var BAR_PX = 5;            // step between bars (bar 3 px, gap 2 px)
    var MIN_BARS = 120;        // a narrow screen (a phone) gets at least this many, down to a step of BAR_MIN_PX
    var BAR_MIN_PX = 2.5;      // (drawn on the screen's own pixels: 3 to a point on an iPhone)
    var STRIP_PX = 2;          // step of the strips
    var STRIP_H = 10;          // height of the strips
    var DB_RANGE = 60;         // dB scale: 0 .. -60 dBFS (the values are 0..1000 of full scale)
    var CREST_HEIGHT = 24;     // height of the bars by dynamics: 0 .. CREST_HEIGHT dB peak to RMS
    var CREST_SPREAD = 3;      // the color scale per track or album spans at least this many dB
    var PREF_MS = 60000;       // the settings of the plugin are asked again every minute
    var SHAPES = ["wave", "bottom", "contour", "stereo", "strip", "bar"];
    var STEREO_TRIES = 8;      // a playing track WaveformStereo has not measured yet: asked again this many times ...
    var STEREO_MS = 5000;      // ... this far apart (it puts the playing track first; a track takes a few seconds)
    var COLORS = ["theme", "loudness", "heat", "dynamics"];
    var PEAK_ALPHA = 0.45;     // the peaks behind the RMS
    var GAP_PX = 6;            // room between the bottom of the waveform and the buttons below it
    var LOUD_MIN = 6;          // loudness color: spread over the track's own range in dB (from its quiet 10% to
    var LOUD_MAX = 24;         // its loudest moment), at least LOUD_MIN and at most LOUD_MAX dB
    // displays of the versions 0.6.10.1 - 0.6.10.3 (a browser may still have one): [form, color]
    var LEGACY = { compact: ["wave", null], loudness: ["strip", "loudness"], dynamics: ["strip", "dynamics"] };
    var DISPLAY_KEY = "waveform-display";
    var MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", "Courier New", monospace';    // tooltip and menu
    var COLOR_KEY = "waveform-color";
    var HEIGHT_KEY = "waveform-barheight";
    var HEIGHTS = ["level", "crest"];
    var SILENCE_LEVEL = 3;     // marks: silence is a level of at most this (0..1000, about -50 dBFS) ...
    var SILENCE_SECS = 2;      // ... for at least this long
    var LOUDEST_SECS = 3;      // the loudest moment: the loudest stretch of this length (tracks of 20 s and longer)
    var QUEUE_MS = 1000;       // the DR values in the queue and on the browse pages are put in place every second ...
    var QUEUE_BATCH = 100;     // ... and asked for this many tracks at a time
    var CHAIN_MS = 15000;      // the signal chain is asked again this often (and when the track or player changes) ...
    var CHAIN_OPEN_MS = 4000;  // ... and this often while its overview is open

    // texts in Dutch and English; Material sets the language of LMS on <html lang>, the browser's is the fallback
    var TEXTS = { nl: {
        chain: {
            title: "Signaalketen", close: "Sluiten", ok: "alles klopt", ignore: "Negeren", unignore: "Niet meer negeren", ignored: "genegeerd",
            ignoreTip: "Deze melding negeren voor deze speler: ze blijft hier als herinnering staan, maar telt niet meer mee in de formaatregel", warning: "waarschuwing", warnings: "waarschuwingen", note: "opmerking", notes: "opmerkingen", asking: "bezig met vragen…",
            nothing: "niets speelt", stream: "stream", rg: "ReplayGain", applied: "toegepast", volume: "volume", muted: "gedempt",
            on: "aan", off: "uit", dspOn: "DSP aan", dspOff: "DSP uit (alleen omzetten)", bands: "banden", balance: "balans", right: "rechter", left: "linker", softer: { l: "links zachter", r: "rechts zachter" }, side: { r: "rechts", l: "links" },
            width: "breedte", delay: "vertraging", native: "ongewijzigd doorgegeven", transcoded: "omgezet", unchanged: "niet omgezet", decoded: "uitgepakt", repacked: "opnieuw verpakt (lossless)", reencoded: "opnieuw gecodeerd en verpakt (lossy)", asPcm: "PCM", bitPerfect: "bit\u2011perfect", nothingApplied: "niets toegepast", gets: "{name} krijgt", to: "naar", flowInto: "tot één doorlopende stream", output: "Bewerkingen",
            max: "max.", mode: "stand", gaplessNext: "gapless: volgend nummer vooraf", gaplessFlow: "gapless: flow mode", gaplessOff: "gapless uit",
            volCtl: "Lyrion-volume:", volInBridge: "digitaal in de brug", volIgnored: "genegeerd (regel op de {dev})", volFixed: "vaste uitgang (regel op de {amp})", ampWord: "versterker", guess: "schatting", measured: "gemeten", dspBits: "via SqueezeDSP", heard: "Je hoort", measuring: "bitrate: wordt gemeten", lossless: "lossless", lossy: "lossy", unreachable: "niet bereikbaar", standby: "standby", input: "ingang",
            rgModes: ["uit", "nummer", "album", "slim"],
            blocks: { file: "Bestand", player: "Speler", airplay: "AirPlay-brug", upnp: "UPnP-brug",
                amp: "Versterker", device: "Apparaat" },
            digital: "digitaal",
            passVol: "geeft het volume door aan de {dev}", rgFrom: { track: "nummer", album: "album", fixed: "vaste waarde", spotify: "Spotify: vaste waarde" }, fixedVol: "vaste uitgang: het volume regelt de {amp}",
            rgDefault: { remote: "voor internetstreams", local: "voor lokale muziekbestanden" },
            syncFrom: "instellingen van {name}", syncGroup: "gegroepeerd met {names}",
            asPlayer: "Lyrion-speler", modeAuto: "elk nummer naar FLAC, eigen resolutie", modeThru: "ongewijzigd doorgeven", upnpDevice: "UPnP", airplayDevice: "AirPlay",
            warn: {
                rg_double: ["ReplayGain wordt twee keer toegepast: door Lyrion én door SqueezeDSP.", "Zet bij deze speler Audio → Volumeaanpassing op ‘geen’; SqueezeDSP past het al toe."],
                rg_off: ["ReplayGain staat uit, in Lyrion en in SqueezeDSP.", "Wil je gelijke luidheid tussen nummers, zet het dan aan in SqueezeDSP of bij de speler (Audio → Volumeaanpassing)."],
                dsp_bypass: ["De stream gaat door SqueezeDSP terwijl de DSP uit staat: hij wordt alleen omgezet.", "Zet de DSP aan, of haal de speler uit SqueezeDSP."],
                dsp_skipped: ["Dit nummer gaat buiten SqueezeDSP om: Lyrion kiest zijn eigen regel {from} \u2192 {to}. Room EQ, filters en de ReplayGain van SqueezeDSP gelden dus niet.", "Zet in Lyrion bij Instellingen \u2192 Geavanceerd \u2192 Bestandstypen de regel {from} \u2192 {to} uit; dan neemt Lyrion die van SqueezeDSP (naar FLAC)."],
                balance: ["Het {side} kanaal is {abs} zachter (balans in SqueezeDSP: {bal}).", "Als dat geen bewuste keuze is, zet de balans dan op 0."],
                lossy: ["Een verliesvrij bestand ({from}) wordt als {to} verstuurd.", "Kijk bij de speler naar Bitrate-beperking (Audio) en naar de formaten van de brug."],
                rate_down: ["De samplefrequentie gaat omlaag: {from} → {to}.", "De speler, de brug of een instelling (bitrate-beperking, SqueezeDSP) kan niet hoger."],
                bits_down: ["De bitdiepte gaat omlaag: {from} → {to} bit.", ""],
                max_rate: ["Deze speler kan maximaal {max}: {rate} wordt omgezet.", ""],
                sync_slave: ["Gegroepeerd met {master}: de getoonde audiobewerkingen zijn van die speler.", ""],
                airplay: ["AirPlay: alles gaat als 16 bit / 44,1 kHz naar het apparaat (Lyrion stuurt {bits} bit / {rate}).", "Zo werkt AirPlay. Via de UPnP-brug kan het hoger, als het apparaat dat ondersteunt."],
                upnp_thru_rg: ["De UPnP-brug staat op ‘thru’: de ReplayGain van Lyrion wordt dan niet toegepast.", "Zet de brug op flac of pcm, of gebruik de ReplayGain van SqueezeDSP."],
                upnp_16: ["De UPnP-brug kapt 24 bit af tot 16 bit (L24_format 2).", ""],
                upnp_gapped: ["Gapless staat uit in de UPnP-brug: tussen de nummers valt een pauze.", "Zet bij de brug onder Streaming options ‘Gapless’ op Yes, of gebruik flow mode."],
                amp_unreachable: ["De versterker antwoordt niet.", "Staat ‘Network Standby’ aan? Gebruikt een ander programma (Home Assistant, Homebridge…) de poort al?"],
                amp_standby: ["De versterker staat op standby.", ""],
                amp_mode: ["De versterker staat op {mode}, niet op Pure Direct of Direct: zijn eigen bewerking telt mee.", "Zet hem op Pure Direct als je alleen SqueezeDSP wilt laten corrigeren."],
                amp_double_eq: ["Audyssey MultEQ staat aan bovenop de Room EQ-correctie: de kamer wordt twee keer gecorrigeerd.", "Zet de versterker op Pure Direct, of MultEQ uit."],
                amp_multeq: ["Audyssey MultEQ staat aan ({multeq}).", ""],
                amp_dynvol: ["Dynamic Volume ({dynvol}) drukt de dynamiek samen.", "Zet het uit, of gebruik Pure Direct."],
                amp_double_loudness: ["Dynamic EQ van de versterker én Loudness van SqueezeDSP: twee keer loudness.", "Kies er één."],
                amp_dyneq: ["Dynamic EQ staat aan: de klank wordt aangepast aan het volume, zoals loudness.", ""]
            }
        },
        names: { wave: "golfvorm", bottom: "skyline", contour: "contour", stereo: "stereo", strip: "vlakke strook",
            bar: "voortgangsbalk" },
        measured: { stereo: "gemeten in stereo (WaveformStereo)", mono: "gemeten in mono (Waveform)" }, corr: "corr. L/R",
        avg: "gem.", peak: "piek",
        level: "Niveau op dit moment (gemiddeld, dBFS van het bestand)", comma: true,
        silence: "stilte", loudest: "luidste moment", average: "gemiddeld", album: "album", dr: "Dynamisch bereik",
        colorNames: { theme: "themakleur", loudness: "volume", heat: "warmte", dynamics: "dynamiek" },
        form: "Vorm", color: "Kleur", height: "Hoogte", heights: { level: "volume", crest: "dynamiek" }, dyn: "dyn.",
        reset: "Standaard", menuTitle: "Golfvorm", menuSub: "Alleen op dit apparaat; de standaard staat in de instellingen van de plugin", menu: "Klik: vorm, kleur en hoogte kiezen",
        resetTip: "Wist de keuzes van dit apparaat; daarna gelden weer de instellingen van de plugin"
    }, en: {
        chain: {
            title: "Signal chain", close: "Close", ok: "all fits", ignore: "Ignore", unignore: "Stop ignoring", ignored: "ignored",
            ignoreTip: "Ignore this warning for this player: it stays here as a reminder, but no longer counts in the format line", warning: "warning", warnings: "warnings", note: "note", notes: "notes", asking: "asking…",
            nothing: "nothing plays", stream: "stream", rg: "ReplayGain", applied: "applied", volume: "volume", muted: "muted",
            on: "on", off: "off", dspOn: "DSP on", dspOff: "DSP off (only converted)", bands: "bands", balance: "balance", right: "right", left: "left", softer: { l: "left softer", r: "right softer" }, side: { r: "right", l: "left" },
            width: "width", delay: "delay", native: "passed on unchanged", transcoded: "converted", unchanged: "not converted", decoded: "decoded", repacked: "repacked (lossless)", reencoded: "re\u2011encoded and packed (lossy)", asPcm: "PCM", bitPerfect: "bit\u2011perfect", nothingApplied: "nothing applied", gets: "{name} gets", to: "to", flowInto: "into one continuous stream", output: "Processing",
            max: "max.", mode: "mode", gaplessNext: "gapless: next track in advance", gaplessFlow: "gapless: flow mode", gaplessOff: "gapless off",
            volCtl: "Lyrion volume:", volInBridge: "digital in the bridge", volIgnored: "ignored (set it on the {dev})", volFixed: "fixed output (set it on the {amp})", ampWord: "amplifier", guess: "estimate", measured: "measured", dspBits: "via SqueezeDSP", heard: "You hear", measuring: "bitrate: being measured", lossless: "lossless", lossy: "lossy", unreachable: "not reachable", standby: "standby", input: "input",
            rgModes: ["off", "track", "album", "smart"],
            blocks: { file: "File", player: "Player", airplay: "AirPlay bridge", upnp: "UPnP bridge",
                amp: "Receiver", device: "Device" },
            digital: "digital",
            passVol: "passes the volume on to the {dev}", rgFrom: { track: "track", album: "album", fixed: "fixed gain", spotify: "Spotify: fixed gain" }, fixedVol: "fixed output: the {amp} sets the volume",
            rgDefault: { remote: "for remote streams", local: "for local tracks" },
            syncFrom: "settings of {name}", syncGroup: "grouped with {names}",
            asPlayer: "Lyrion player", modeAuto: "each track to FLAC, own resolution", modeThru: "passed on unchanged", upnpDevice: "UPnP", airplayDevice: "AirPlay",
            warn: {
                rg_double: ["ReplayGain is applied twice: by Lyrion and by SqueezeDSP.", "Set Audio → Volume adjustment of this player to ‘none’; SqueezeDSP already applies it."],
                rg_off: ["ReplayGain is off, in Lyrion and in SqueezeDSP.", "For the same loudness between tracks, turn it on in SqueezeDSP or for the player (Audio → Volume adjustment)."],
                dsp_bypass: ["The stream goes through SqueezeDSP while the DSP is off: it is only converted.", "Turn the DSP on, or take the player out of SqueezeDSP."],
                dsp_skipped: ["This track goes past SqueezeDSP: Lyrion takes its own rule {from} \u2192 {to}. Room EQ, filters and SqueezeDSP's ReplayGain do not apply.", "In Lyrion, turn off the rule {from} \u2192 {to} under Settings \u2192 Advanced \u2192 File Types; then Lyrion takes SqueezeDSP's (to FLAC)."],
                balance: ["The {side} channel is {abs} softer (balance in SqueezeDSP: {bal}).", "If that is not a deliberate choice, set the balance to 0."],
                lossy: ["A lossless file ({from}) is sent as {to}.", "Look at the player's Bitrate limiting (Audio) and at the formats of the bridge."],
                rate_down: ["The sample rate goes down: {from} → {to}.", "The player, the bridge or a setting (bitrate limiting, SqueezeDSP) cannot go higher."],
                bits_down: ["The bit depth goes down: {from} → {to} bit.", ""],
                max_rate: ["This player can do at most {max}: {rate} is converted.", ""],
                sync_slave: ["Grouped with {master}: the audio processing shown is that player's.", ""],
                airplay: ["AirPlay: everything goes to the device as 16 bit / 44.1 kHz (Lyrion sends {bits} bit / {rate}).", "That is how AirPlay works. The UPnP bridge can go higher, when the device supports it."],
                upnp_thru_rg: ["The UPnP bridge is set to ‘thru’: Lyrion's ReplayGain is then not applied.", "Set the bridge to flac or pcm, or use SqueezeDSP's ReplayGain."],
                upnp_16: ["The UPnP bridge truncates 24 bit to 16 bit (L24_format 2).", ""],
                upnp_gapped: ["Gapless is off in the UPnP bridge: there is a pause between tracks.", "Set ‘Gapless’ to Yes under Streaming options of the bridge, or use flow mode."],
                amp_unreachable: ["The receiver does not answer.", "Is ‘Network Standby’ on? Does another program (Home Assistant, Homebridge…) use the port?"],
                amp_standby: ["The receiver is in standby.", ""],
                amp_mode: ["The receiver is set to {mode}, not Pure Direct or Direct: its own processing counts.", "Set it to Pure Direct to let only SqueezeDSP correct."],
                amp_double_eq: ["Audyssey MultEQ is on on top of the Room EQ correction: the room is corrected twice.", "Set the receiver to Pure Direct, or MultEQ off."],
                amp_multeq: ["Audyssey MultEQ is on ({multeq}).", ""],
                amp_dynvol: ["Dynamic Volume ({dynvol}) compresses the dynamics.", "Turn it off, or use Pure Direct."],
                amp_double_loudness: ["The receiver's Dynamic EQ and SqueezeDSP's Loudness: loudness twice.", "Choose one."],
                amp_dyneq: ["Dynamic EQ is on: the sound follows the volume, like loudness.", ""]
            }
        },
        names: { wave: "waveform", bottom: "skyline", contour: "contour", stereo: "stereo", strip: "flat strip",
            bar: "progress bar" },
        measured: { stereo: "measured in stereo (WaveformStereo)", mono: "measured in mono (Waveform)" }, corr: "corr. L/R",
        avg: "avg", peak: "peak",
        level: "Level at this moment (average, dBFS of the file)", comma: false,
        silence: "silence", loudest: "loudest moment", average: "average", album: "album", dr: "Dynamic range",
        colorNames: { theme: "theme color", loudness: "volume", heat: "heat", dynamics: "dynamics" },
        form: "Form", color: "Color", height: "Height", heights: { level: "volume", crest: "dynamics" }, dyn: "dyn.",
        reset: "Default", menuTitle: "Waveform", menuSub: "On this device only; the default is in the settings of the plugin", menu: "Click: choose form, color and height",
        resetTip: "Clears the choices of this device; then the settings of the plugin apply again"
    } };
    var T = TEXTS.en;

    var serverLang = "";       // the language of Lyrion's settings (pref "language"), asked with the display options
    function setLanguage() {
        var root = document.documentElement, lang = serverLang || (root && root.getAttribute && root.getAttribute("lang")) || navigator.language || "";
        T = /^nl/i.test(lang) ? TEXTS.nl : TEXTS.en;
    }

    var waves = {};            // url -> { state: loading|wait|ok|none, rms, peak, max, maxPeak, tries, retry }
    var order = [];
    var np = null;
    var opts = { display: "wave", color: "theme", layers: "rms", scale: "lin", height: "normal", hoverdb: 1, livedb: 0,
        silence: 1, loudest: 1, queuedr: 1, barheight: "level", dynscale: "fixed", dynlow: 6, dynhigh: 18, dynsmooth: 3,
        usestereo: 1, browsedr: 1, lrlabels: 1, chain: 0 };
    var prefAsked = 0;
    var curWave = null;        // the waveform of the playing track (for the dB under the mouse)
    var curDuration = 0;       // its length in seconds (the time in the tooltip)
    var tipEl = null, tipTimer = null;
    var menuEl = null, menuTheme = "theme--dark";    // the menu of the DR value
    var chainData = null, chainKey = null, chainAsked = 0, chainBusy = false, chainEl = null, chainTheme = "theme--dark", chainShown = null, chainSig = null;
    var queueDr = {};          // track id -> DR (null: none)
    var albumDr = {};          // album id -> album DR (null: none, or not every track measured)
    var queueAsked = 0, queueBusy = false;

    function globalType(name) {
        try {
            return (0, eval)("typeof " + name);
        } catch (e) {
            return "undefined";
        }
    }

    function missingGlobals() {
        return ["app", "lmsCommand"].filter(function (name) { return "undefined" == globalType(name); });
    }

    function findVm(vm, name) {
        if (vm.$options && name == vm.$options.name) {
            return vm;
        }
        var kids = vm.$children || [];
        for (var i = 0; i < kids.length; ++i) {
            var found = findVm(kids[i], name);
            if (found) {
                return found;
            }
        }
        return undefined;
    }

    function findNp(vm) {
        return findVm(vm, "lms-now-playing");
    }

    // this browser's choice (clicking the DR value), else the setting of the plugin (both may be a display of
    // an earlier version, see LEGACY)
    function chosen() {
        var d = null;
        try {
            d = window.localStorage.getItem(DISPLAY_KEY);
        } catch (e) {
        }
        return SHAPES.indexOf(d) >= 0 || LEGACY[d] ? d : opts.display;
    }

    function shape() {
        var d = chosen();
        return LEGACY[d] ? LEGACY[d][0] : SHAPES.indexOf(d) >= 0 ? d : "wave";
    }

    function local(key) {
        try {
            return window.localStorage.getItem(key);
        } catch (e) {
            return null;
        }
    }

    function setLocal(key, value) {
        try {
            if (null === value) {
                window.localStorage.removeItem(key);
            } else {
                window.localStorage.setItem(key, value);
            }
        } catch (e) {
        }
    }

    function color() {
        var d = chosen(), c = local(COLOR_KEY);
        if (COLORS.indexOf(c) >= 0) {
            return c;
        }
        return LEGACY[d] && LEGACY[d][1] ? LEGACY[d][1] : COLORS.indexOf(opts.color) >= 0 ? opts.color : "theme";
    }

    function barheight() {
        var h = local(HEIGHT_KEY);
        return HEIGHTS.indexOf(h) >= 0 ? h : HEIGHTS.indexOf(opts.barheight) >= 0 ? opts.barheight : "level";
    }

    function compact() {
        return "compact" == chosen() || "compact" == opts.height || "strip" == shape();
    }

    // the menu of the DR value: the forms and the colors for this browser, and back to the settings
    function closeMenu() {
        if (menuEl) {
            menuEl.remove();
            menuEl = null;
        }
    }

    // the choices of this device, in a dialog as Material's own: a choice applies at once (the dialog stays open),
    // a click beside it closes it
    function openMenu(ev) {
        ev.preventDefault();
        ev.stopPropagation();    // the DR value is in the format line and the bottom bar, which have their own clicks
        if (menuEl) {
            closeMenu();
            return;
        }
        closeChain();
        var d = dialog("wf-chain-root wf-menu-root", closeMenu);
        menuEl = d.root;
        menuTheme = d.theme;
        renderMenu();
    }

    function renderMenu() {
        var content = menuEl.querySelector(".v-dialog__content");
        while (content.firstChild) {
            content.removeChild(content.firstChild);
        }
        var dlg = node("div", "v-dialog v-dialog--active v-dialog--scrollable wf-chain-dialog");
        dlg.style.width = "460px";
        var card = node("div", "v-card v-sheet " + menuTheme);
        var text = node("div", "v-card__text");
        text.appendChild(node("div", "item-info-header wf-chain-head", T.menuTitle));
        text.appendChild(node("p", "item-info-text wf-chain-first", T.menuSub));
        text.appendChild(node("hr", "v-divider " + menuTheme + " wf-chain-divider"));
        var pick = function (key, v) {
            setLocal(key, v);
            tick();
            renderMenu();
        };
        function row(title, list, names, cur, key) {
            text.appendChild(node("div", "item-info-header", title));
            var opts = node("p", "item-info-text wf-menu-opts");
            list.forEach(function (v) {
                var b = node("button", "wf-menu-opt" + (v == cur ? " wf-menu-on" : ""), names[v]);
                b.type = "button";
                b.addEventListener("click", function (e) {
                    e.stopPropagation();
                    pick(key, v);
                });
                opts.appendChild(b);
            });
            text.appendChild(opts);
        }
        row(T.form, SHAPES, T.names, shape(), DISPLAY_KEY);
        row(T.color, COLORS, T.colorNames, color(), COLOR_KEY);
        row(T.height, HEIGHTS, T.heights, barheight(), HEIGHT_KEY);
        card.appendChild(text);
        var actions = node("div", "v-card__actions");
        var reset = node("button", "v-btn v-btn--flat " + menuTheme);
        reset.type = "button";
        reset.title = T.resetTip;
        reset.appendChild(node("div", "v-btn__content", T.reset));
        reset.addEventListener("click", function (e) {
            e.stopPropagation();
            setLocal(DISPLAY_KEY, null);
            setLocal(COLOR_KEY, null);
            setLocal(HEIGHT_KEY, null);
            tick();
            renderMenu();
        });
        actions.appendChild(reset);
        actions.appendChild(node("div", "spacer"));
        var close = node("button", "v-btn v-btn--flat " + menuTheme);
        close.type = "button";
        close.appendChild(node("div", "v-btn__content", T.chain.close));
        close.addEventListener("click", function (e) {
            e.stopPropagation();
            closeMenu();
        });
        actions.appendChild(close);
        card.appendChild(actions);
        dlg.appendChild(card);
        content.appendChild(dlg);
    }

    function askPref() {
        if (Date.now() < prefAsked + PREF_MS) {
            return;
        }
        prefAsked = Date.now();
        lmsCommand("", ["pref", "language", "?"]).then(function (resp) {
            var l = resp && resp.data && resp.data.result && resp.data.result._p2;
            serverLang = l ? "" + l : "";
        }).catch(function () {});
        lmsCommand("", ["waveform", "display"]).then(function (resp) {
            var res = (resp && resp.data && resp.data.result) || {};
            for (var k in opts) {
                if (undefined !== res[k]) {
                    opts[k] = "number" == typeof opts[k] ? +res[k] : "" + res[k];
                }
            }
        }).catch(function () {});
    }

    // 0..1000 of full scale -> dBFS (null below the range)
    function toDb(v) {
        return v > 0 ? 20 * Math.log10(v / 1000) : null;
    }

    function fmtDb(v, decimals) {
        var db = toDb(v);
        if (null === db || db < -DB_RANGE) {
            return "< −" + DB_RANGE + " dB";
        }
        var s = Math.abs(db).toFixed(decimals);
        if (T.comma) {
            s = s.replace(".", ",");
        }
        return (db < -0.05 ? "−" : "") + s + " dB";
    }

    function fmtDbNum(db, decimals) {
        var s = Math.abs(db).toFixed(decimals);
        if (T.comma) {
            s = s.replace(".", ",");
        }
        return (db < -0.05 ? "\u2212" : "") + s + " dBFS";
    }

    // height of a value, 0..1
    function level(v, scale, max) {
        if ("db" == scale) {
            var db = toDb(v);
            return null === db ? 0 : Math.max(0, Math.min(1, (db + DB_RANGE) / DB_RANGE));
        }
        return Math.max(0, Math.min(1, v / (max || 1)));
    }

    // the range the loudness color is spread over: { lo, hi } in dBFS
    function loudRange(rms) {
        var dbs = rms.map(toDb).filter(function (d) { return null !== d && d > -DB_RANGE; }).sort(function (a, b) { return a - b; });
        if (!dbs.length) {
            return { lo: -DB_RANGE, hi: 0 };
        }
        var hi = dbs[dbs.length - 1], lo = dbs[Math.floor(dbs.length * 0.1)];
        return { lo: hi - Math.max(LOUD_MIN, Math.min(LOUD_MAX, hi - lo)), hi: hi };
    }

    function remember(url, w) {
        waves[url] = w;
        order = order.filter(function (u) { return u != url; });
        order.push(url);
        while (order.length > CACHE) {
            delete waves[order.shift()];
        }
    }

    // the waveform is there, but its DR is not measured yet (waveform from an earlier version, being computed
    // again): ask again, and the waveform stays on screen
    function refreshDr(url, w) {
        if (w.drBusy || w.drTries >= 40 || Date.now() < (w.drRetry || 0)) {
            return;
        }
        w.drBusy = true;
        w.drTries = (w.drTries || 0) + 1;
        lmsCommand("", ["waveform", "get", "url:" + url]).then(function (resp) {
            var res = (resp && resp.data && resp.data.result) || {};
            if (undefined !== res.dr) {
                w.dr = +res.dr;
                w.albumDr = undefined === res.album_dr ? null : +res.album_dr;
                w.drPeak = undefined === res.dr_peak ? null : +res.dr_peak;
                w.loudAvg = undefined === res.loud ? null : +res.loud;
                w.albumLoud = undefined === res.album_loud ? null : +res.album_loud;
                w.albumCrest = Array.isArray(res.album_crest) && 2 == res.album_crest.length ? res.album_crest.map(Number) : null;
            }
        }).catch(function () {}).then(function () {
            w.drBusy = false;
            w.drRetry = Date.now() + (w.drTries < 15 ? RETRY_FAST * 2 : RETRY_MS * 2);
        });
    }

    // the waveform from the answer of ["waveform","get"] or ["wavestereo","get"] into w (false: none in it)
    function apply(w, res) {
        if (!Array.isArray(res.rms) || !res.rms.length) {
            return false;
        }
        var n = res.rms.length, arr = function (a) { return Array.isArray(a) && a.length == n ? a.map(Number) : null; };
        w.rms = res.rms.map(Number);
        w.peak = arr(res.peak) || w.rms;
        w.max = Math.max.apply(null, w.rms) || 1;
        w.maxPeak = Math.max.apply(null, w.peak) || 1;
        w.loud = loudRange(w.rms);
        w.peakL = arr(res.peak_l);
        w.peakR = arr(res.peak_r);
        w.rmsL = arr(res.rms_l);
        w.rmsR = arr(res.rms_r);
        w.corr = arr(res.corr);
        w.stereo = !!(res.stereo && w.peakL && w.peakR && w.rmsL && w.rmsR);
        w.maxRmsLR = w.stereo ? Math.max(Math.max.apply(null, w.rmsL), Math.max.apply(null, w.rmsR)) || 1 : w.max;
        w.crest = null;    // computed again from the new values
        w.marks = null;
        if (undefined !== res.dr || !w.stereo) {
            w.dr = undefined === res.dr ? null : +res.dr;
            w.albumDr = undefined === res.album_dr ? null : +res.album_dr;
            w.drPeak = undefined === res.dr_peak ? null : +res.dr_peak;
        }
        w.loudAvg = undefined === res.loud ? null : +res.loud;
        w.albumLoud = undefined === res.album_loud ? null : +res.album_loud;
        w.albumCrest = Array.isArray(res.album_crest) && 2 == res.album_crest.length ? res.album_crest.map(Number) : null;
        w.state = "ok";
        return true;
    }

    function result(resp) {
        return (resp && resp.data && resp.data.result) || {};
    }

    // a local file that WaveformStereo has not measured yet: asked again a few times (it measures the playing track
    // first); the waveform on screen stays until the stereo one is there
    function upgrade(url, w) {
        if (!opts.usestereo || w.stereo || w.stereoBusy || (w.stereoTries || 0) >= STEREO_TRIES || Date.now() < (w.stereoRetry || 0)
            || url.indexOf("file:") != 0) {
            return;
        }
        w.stereoBusy = true;
        w.stereoTries = (w.stereoTries || 0) + 1;
        lmsCommand("", ["wavestereo", "get", "url:" + url]).then(function (resp) {
            var res = result(resp);
            if (res.stereo) {
                apply(w, res);
            } else if ("not_ready" != res.error) {
                w.stereoTries = STEREO_TRIES;    // no WaveformStereo, or a track it does not do
            }
        }).catch(function () {
            w.stereoTries = STEREO_TRIES;
        }).then(function () {
            w.stereoBusy = false;
            w.stereoRetry = Date.now() + STEREO_MS;
        });
    }

    function load(url) {
        var w = waves[url];
        if (w && "ok" == w.state && null === w.dr && url.indexOf("file:") == 0) {
            refreshDr(url, w);
        }
        if (w && "ok" == w.state) {
            upgrade(url, w);
        }
        if (w && ("ok" == w.state || "none" == w.state || "loading" == w.state || ("wait" == w.state && Date.now() < w.retry))) {
            return w;
        }
        var tries = w ? w.tries + 1 : 1;
        w = { state: "loading", tries: tries };
        remember(url, w);
        var mono = function () { return lmsCommand("", ["waveform", "get", "url:" + url]); };
        var ask = opts.usestereo && url.indexOf("file:") == 0
            ? lmsCommand("", ["wavestereo", "get", "url:" + url]).then(function (resp) {
                if (result(resp).stereo) {
                    return resp;
                }
                if ("not_ready" != result(resp).error) {
                    w.stereoTries = STEREO_TRIES;
                }
                return mono();
            }, function () {
                w.stereoTries = STEREO_TRIES;
                return mono();
            })
            : mono();
        ask.then(function (resp) {
            var res = result(resp);
            if (apply(w, res)) {
                return;
            }
            if ("not_ready" == res.error && tries < RETRY_LIMIT) {
                w.state = "wait";
                w.retry = Date.now() + (tries < 15 ? RETRY_FAST : RETRY_MS);
            } else {
                w.state = "none";
            }
        }).catch(function () {
            w.state = "wait";
            w.retry = Date.now() + 4 * RETRY_MS;
        });
        return w;
    }

    function addStyle() {
        var css = document.createElement("style");
        css.textContent =
            // wave 40 px: grows upwards (the format line goes up by the same amount, the 5 px gap to the wave
            // stays), the bottom edge and the buttons below stay where they were; the times left and right in the middle of the wave
            // --wf-lift (0..20 px, set in tick): how far the wave and the format line go up. On a short phone
            // screen there is less room under the track details (rating stars), then the wave is lower; the
            // space it takes in the layout stays 40 px, so nothing else moves
            ".pbar.wf-on, .msk-is-non-touch .pbar.wf-on:hover { height: calc(20px + var(--wf-lift, 20px)) !important; margin-top: 5px !important;" +
            " margin-bottom: calc(20px - var(--wf-lift, 20px)) !important;" +
            " transform: translateY(calc(-1 * var(--wf-lift, 20px) - " + GAP_PX + "px)); background: transparent !important; border-radius: 0; }" +
            "body.wf-np .np-tech { transform: translateY(calc(-1 * var(--wf-lift, 20px) - " + GAP_PX + "px)); }" +
            "body.wf-np .np-pos, body.wf-np .np-duration { transform: translateY(calc((20px - var(--wf-lift, 20px)) / 2 - 3px - " + GAP_PX + "px)); }" +
            ".pbar.wf-on .value, .pbar.wf-on .buffer { opacity: 0 !important; }" +
            ".pbar .wf-canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; pointer-events: none; display: none; }" +
            ".pbar.wf-on .wf-canvas { display: block; }" +
            ".wf-dr { white-space: nowrap; cursor: pointer; }" +
            ".wf-lvl { white-space: nowrap; font-variant-numeric: tabular-nums; }" +
            // Material's own tooltip (Vuetify): its gray and shadow, the corners of its dialogs (4 px); the words in Material's font, the numbers in
            // the code font, so they stay put while the mouse or finger moves
            ".wf-tip { position: fixed; z-index: 1000; pointer-events: none; padding: 8px 14px; border-radius: 4px; font-size: 12.5px; line-height: 18px;" +
            " white-space: nowrap; color: #fff; display: none; background: #616161; font-family: Roboto, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;" +
            " box-shadow: 0 3px 1px -2px rgba(0,0,0,.2), 0 2px 2px 0 rgba(0,0,0,.14), 0 1px 5px 0 rgba(0,0,0,.12); }" +
            ".wf-tip-head { display: flex; justify-content: space-between; gap: 14px; margin-bottom: 2px; }" +
            ".wf-tip-mark, .wf-tip-lbl, .wf-tip-u, .wf-tip-ch { color: rgba(255,255,255,.75); }" +
            ".wf-tip-grid { display: grid; grid-template-columns: auto minmax(6ch, auto) auto; column-gap: 8px; align-items: baseline; }" +
            ".wf-tip-grid.wf-tip-lr { grid-template-columns: auto minmax(6ch, auto) minmax(6ch, auto) auto; }" +
            ".wf-tip-lbl { padding-right: 10px; }" +
            ".wf-tip-n, .wf-tip-ch { text-align: right; } .wf-tip-n { font-family: 'Roboto Mono', " + MONO + "; font-variant-numeric: tabular-nums; }" +
            ".wf-tip-lr .wf-tip-n + .wf-tip-n, .wf-tip-lr .wf-tip-ch + .wf-tip-ch { padding-left: 14px; }" +
            ".wf-tip-span { grid-column: 2 / span 2; }" +
            // Material's own time tooltip (Vuetify) stays hidden behind ours; ours shows the time as well
            "body.wf-tip-on .v-tooltip__content { visibility: hidden !important; }" +
            ".wf-qdr, .wf-bdr { margin-right: 8px; font-size: 0.85em; font-variant-numeric: tabular-nums; }" +
            ".v-list__tile__title .wf-bdr { margin: 0 0 0 8px; }" +
            ".subtoolbar-title .wf-bdr { margin: 0 0 0 10px; font-size: 0.8em; }" +
            ".wf-menu-opts { display: flex; flex-wrap: wrap; gap: 6px; }" +
            ".wf-menu-opt { cursor: pointer; padding: 0 12px; height: 28px; border-radius: 14px; border: 1px solid rgba(128,128,128,.45);" +
            " color: inherit; background: transparent; font: inherit; font-size: var(--small-font-size, 13px); white-space: nowrap; }" +
            ".wf-menu-opt:hover { background: rgba(128,128,128,.15); }" +
            ".wf-menu-on, .wf-menu-on:hover { background: var(--active-color, #2196f3); border-color: var(--active-color, #2196f3); color: #fff; }" +
            ".wf-chain { cursor: pointer; font-family: 'Material Icons'; font-size: 1.15em; vertical-align: -0.2em; margin-left: 6px; }" +
            ".wf-chain-root .v-overlay { z-index: 1001; } .wf-chain-root .v-dialog__content { z-index: 1002; }" +
            ".wf-chain-dialog { max-width: calc(100vw - 32px); }" +
            ".wf-chain-first { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }" +
            ".wf-chain-chip { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 12px; border-radius: 13px;" +
            " font-size: var(--small-font-size, 13px); white-space: nowrap; margin-left: auto; }" +
            ".wf-chip-icon { font-size: 18px; }" +
            ".wf-chip-short { display: none; } .wf-chip-short:empty { display: none !important; }" +
            "@media (max-width: 480px) { .wf-chip-long { display: none; } .wf-chip-short { display: inline; } .wf-chain-chip { padding: 0 10px; } }" +
            ".wf-step-head { display: flex; align-items: center; gap: 6px; }" +
            ".wf-chain-divider { margin: 0 0 16px; }" +
            ".wf-step { position: relative; display: flex; gap: 22px; }" +
            ".wf-step:not(:last-child)::after, .wf-step.wf-last::after { content: ''; position: absolute; left: 5px; top: 21px; bottom: 4px; width: 2px;" +
            " background: rgba(128,128,128,.3); }" +
            ".wf-step.wf-last::after { bottom: auto; height: calc(var(--wf-tail, 10px) - 10px); }" +    // (to just above the dot, as between the steps)
            // ... at "you hear", with a dot as the steps' in its color (a ring when it is lossy)
            ".wf-step.wf-last::before { content: ''; position: absolute; z-index: 1; left: 0; top: calc(15px + var(--wf-tail, 0px)); width: 12px; height: 12px; border-radius: 50%;" +
            " box-sizing: border-box; background: currentColor; }" +
            ".wf-step.wf-last.wf-hear-lossy::before { background: transparent; border: 3px solid currentColor; }" +
            ".wf-step-icon { flex: 0 0 12px; height: 12px; margin-top: 5px; position: relative; border-radius: 50%; box-sizing: border-box;" +
            " color: var(--active-color, #2196f3); background: currentColor; }" +
            ".wf-step.wf-q-lossy .wf-step-icon { background: transparent; border: 3px solid currentColor; }" +
            ".wf-step.wf-st-warn .wf-step-icon { color: #ffa726; } .wf-step.wf-st-error .wf-step-icon { color: #ef5350; }" +
            ".wf-step.wf-ops .wf-step-icon::after { content: ''; position: absolute; inset: -3px; border-radius: 50%; background: currentColor; animation: wf-pulse 2s ease-out infinite; }" +
            ".wf-step.wf-q-lossy.wf-ops .wf-step-icon::after { inset: -3px; }" +
            ".wf-step-main { flex: 1; min-width: 0; padding-top: 1px; }" +
            ".wf-step-main .item-info-text { margin-bottom: 14px; }" +
            // a step's settings in italics, what it does to the stream under a small header of its own, with a dot in the
            // theme's color on the line (a step within the step: the icon is 36 px wide, then a gap of 16)
            ".wf-link { position: absolute; width: 2px; background: rgba(var(--highlight-rgb, 74,143,216), .4); pointer-events: none; }" +
            ".wf-link::before, .wf-link::after { content: ''; position: absolute; left: -2px; width: 6px; height: 6px; border-radius: 50%; background: rgba(var(--highlight-rgb, 74,143,216), .8); }" +
            ".wf-link::before { top: -3px; } .wf-link::after { bottom: -3px; }" +
            ".wf-link-mid { position: absolute; width: 6px; height: 6px; border-radius: 50%; background: rgba(var(--highlight-rgb, 74,143,216), .8); pointer-events: none; }" +
            ".wf-step-main .wf-dim { color: var(--active-color, #2196f3); opacity: .6; }" +
            ".wf-step-main .wf-plain { margin-top: -10px; }" +
            ".wf-step-main .wf-set { font-style: italic; } .wf-step-main .wf-set + .wf-out-head { margin-top: -8px; } .wf-step-main .item-info-text + .item-info-text.wf-set { margin-top: -10px; }" +
            ".wf-out-head { position: relative; font-size: .85em; }" +
            ".wf-lossy { color: #ffa726; } .wf-tag-lossy { color: #ffa726; background: rgba(255,167,38,.16); } .wf-sep { display: inline-block; width: .22em; height: .22em; border-radius: 50%; background: currentColor; vertical-align: middle;" +
            " overflow: hidden; text-indent: 1em; white-space: nowrap; } .wf-set .wf-sep { margin-left: .15em; }" +
            // the dot, and a ring of the same color that grows and fades from it (not with reduced motion)

            "@keyframes wf-pulse { 0% { transform: scale(1); opacity: .6; } 70%, 100% { transform: scale(2.6); opacity: 0; } }" +
            "@media (prefers-reduced-motion: reduce) { .wf-step.wf-ops .wf-step-icon::after { animation: none; display: none; } }" +
            ".wf-step-main .wf-heard { display: flex; align-items: flex-start; gap: 5px; margin: -10px 0 14px; font-size: var(--small-font-size, 12px); opacity: .7; }" +
            ".wf-step-main .wf-heard + .wf-heard { margin-top: -12px; }" +
            // what you hear stands apart from the chain: three empty lines before it (a larger step than those in the chain; the
            // margins of the two lines collapse, so this is all of the space)
            ".wf-step-main .wf-heard + .wf-heard.wf-hear { margin-top: 60px; }" +
            ".wf-step-main .wf-heard.wf-hear { font-size: inherit; opacity: 1; } .wf-hear .wf-heard-icon { font-size: 1.3em; }" +
            ".wf-hear-ops { font-size: var(--small-font-size, 12px); opacity: .7; margin-top: 2px; }" +
            ".wf-heard-icon { font-size: 15px; }" +
            ".wf-step-status { font-size: 18px; }" +
            ".wf-st-warn .wf-step-status { color: #ffa726; } .wf-st-error .wf-step-status { color: #ef5350; } .wf-st-info .wf-step-status { opacity: .6; }" +
            ".wf-chain-own-colors .v-card { background: #303030; color: #edece7; } .wf-chain-own-colors .item-info-header { color: #90caf9; }" +
            ".wf-chain-own-colors .v-dialog__content { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; }" +
            ".wf-chain-own-colors .v-overlay { position: fixed; inset: 0; background: rgba(0,0,0,.5); }" +
            // on a narrow screen the button goes under the text (the text keeps at least 14em), not beside it
            ".wf-alert { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 6px 10px; margin: -6px 0 16px; padding: 8px 8px 8px 12px; border-radius: 4px; border-left: 3px solid;" +
            " font-size: 14px; line-height: 20px; }" +
            ".wf-alert-icon { font-family: 'Material Icons'; font-size: 18px; line-height: 18px; }" +
            ".wf-alert-text { flex: 1 1 14em; min-width: 0; }" +
            ".wf-alert-fix { opacity: .85; margin-top: 2px; }" +
            ".wf-alert .v-btn { margin: -4px 0 -2px auto; flex: 0 0 auto; }" +
            ".wf-alert-ignored { opacity: .55; } .wf-alert-ignored:hover { opacity: .8; }" +
            ".wf-alert-tag { margin-left: 8px; padding: 0 6px; border-radius: 8px; font-size: 11px; background: rgba(128,128,128,.25); white-space: nowrap; }" +
            ".wf-st-ok.wf-chain-chip { color: #66bb6a; background: rgba(102,187,106,.14); }" +
            ".wf-st-info.wf-chain-chip { background: rgba(128,128,128,.16); }" +
            ".wf-st-warn.wf-chain-chip, .wf-step-status.wf-st-warn { color: #ffa726; } .wf-st-warn.wf-chain-chip { background: rgba(255,167,38,.14); }" +
            ".wf-st-error.wf-chain-chip { color: #ef5350; background: rgba(239,83,80,.14); }" +
            ".wf-st-warn .wf-step-status { color: #ffa726; } .wf-st-error .wf-step-status { color: #ef5350; } .wf-st-info .wf-step-status { opacity: .6; }" +
            ".wf-alert.wf-st-error { border-color: #ef5350; background: rgba(239,83,80,.10); } .wf-alert.wf-st-error .wf-alert-icon { color: #ef5350; }" +
            ".wf-alert.wf-st-warn { border-color: #ffa726; background: rgba(255,167,38,.10); } .wf-alert.wf-st-warn .wf-alert-icon { color: #ffa726; }" +
            ".wf-alert.wf-st-info { border-color: rgba(128,128,128,.45); background: rgba(128,128,128,.10); } .wf-alert.wf-st-info .wf-alert-icon { opacity: .7; }" +
            ".wf-chain-own-colors .wf-chain-dialog { background: #303030; color: #edece7; }" +
            ".wf-chain-body:last-child { padding-bottom: 12px; }";
        document.head.appendChild(css);
    }

    // the played part has Material's color (theme), the rest the same color, more transparent
    function colors(bar) {
        var v = bar.querySelector(".value");
        var c = v ? getComputedStyle(v).backgroundColor : "";
        var m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(c || "");
        return { rgb: m ? m[1] + "," + m[2] + "," + m[3] : "255,255,255" };
    }

    function percentile(sorted, p) {
        return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))];
    }

    // the dynamics (peak to RMS in dB) of every point, null in silence, averaged over opts.dynsmooth seconds;
    // w.crestRaw keeps the values before averaging (the color scale per track)
    function crestSeries(w) {
        var n = w.rms.length, per = curDuration > 0 ? curDuration / n : 0;
        var win = opts.dynsmooth > 0 && per > 0 ? Math.max(1, Math.round(opts.dynsmooth / per)) : 1;
        if (w.crest && w.crestWin === win) {
            return w.crest;
        }
        var raw = w.rms.map(function (r, i) { return r > SILENCE_LEVEL ? 20 * Math.log10(Math.max(w.peak[i], r) / r) : null; });
        var out = raw;
        if (win > 1) {
            var half = Math.floor(win / 2);
            out = raw.map(function (c, i) {
                if (null === c) {
                    return null;
                }
                var sum = 0, k = 0;
                for (var j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); ++j) {
                    if (null !== raw[j]) {
                        sum += raw[j];
                        ++k;
                    }
                }
                return sum / k;
            });
        }
        w.crestRaw = raw;
        w.crest = out;
        w.crestWin = win;
        return out;
    }

    // [red, green] in dB: the fixed limits, or the range of the track or the album (its quiet 10% to its 90%)
    function dynRange(w) {
        var lo = +opts.dynlow, hi = +opts.dynhigh;
        if (!(hi > lo)) {
            lo = 6;
            hi = 18;
        }
        var r = null;
        if ("album" == opts.dynscale && w.albumCrest) {
            r = w.albumCrest.slice();
        } else if ("track" == opts.dynscale || "album" == opts.dynscale) {    // (album: until every track is measured)
            var v = (w.crestRaw || []).filter(function (c) { return null !== c; }).sort(function (a, b) { return a - b; });
            if (v.length) {
                r = [percentile(v, 0.1), percentile(v, 0.9)];
            }
        }
        if (r) {
            var mid = (r[0] + r[1]) / 2;
            if (r[1] - r[0] < CREST_SPREAD) {
                r = [mid - CREST_SPREAD / 2, mid + CREST_SPREAD / 2];
            }
            return r;
        }
        return [lo, hi];
    }

    // the fill of one bar (or piece of contour or strip): o.color theme | loudness | heat | dynamics; dim 1 for the played
    // part, less for the rest; layer 1 for the RMS, PEAK_ALPHA for the peaks behind it
    function paint(col, o, rms, peak, dim, layer, strip, crest) {
        var a = dim * layer, kind = o.color;
        if ("dynamics" == kind) {
            if (null == crest) {
                return "rgba(" + col.rgb + "," + (0.12 * a).toFixed(3) + ")";    // silence: no color
            }
            var hue = Math.round(120 * Math.max(0, Math.min(1, (crest - o.dyn[0]) / (o.dyn[1] - o.dyn[0]))));
            return "hsla(" + hue + ",75%,50%," + a.toFixed(3) + ")";
        }
        var db = toDb(rms), l = null === db || !o.loud ? 0 : Math.max(0, Math.min(1, (db - o.loud.lo) / (o.loud.hi - o.loud.lo)));
        if ("heat" == kind) {
            return "hsla(" + Math.round(240 - 240 * l) + ",80%,50%," + a.toFixed(3) + ")";    // blue, yellow, red
        }
        if ("loudness" == kind || strip) {
            a *= strip ? 0.08 + 0.92 * l : 0.15 + 0.85 * l;
        }
        return "rgba(" + col.rgb + "," + a.toFixed(3) + ")";
    }

    function dimOf(done, playing) {
        return done ? 1 : playing ? 0.4 : 0.3;
    }

    function pill(g, x, y, bw, h) {
        if (g.roundRect) {
            g.beginPath();
            g.roundRect(x, y, bw, h, bw / 2);
            g.fill();
        } else {
            g.fillRect(x, y, bw, h);
        }
    }

    // per bar: the rms of all its points together (the root of the mean of the squares: the rms of the longer
    // stretch, so a short quiet moment still counts), the highest peak, the average dynamics (null: silence)
    function perBar(w, bars, crest) {
        var n = w.rms.length, rms = [], peak = [], cr = [], ch = w.stereo ? { pl: [], pr: [], rl: [], rr: [] } : null;
        for (var i = 0; i < bars; ++i) {
            var a = Math.floor(i * n / bars), b = Math.max(a + 1, Math.floor((i + 1) * n / bars)), r = 0, p = 0, cs = 0, ck = 0, k = 0;
            for (var j = a; j < b && j < n; ++j) {
                r += w.rms[j] * w.rms[j];
                ++k;
                p = Math.max(p, w.peak[j]);
                if (crest && null !== crest[j]) {
                    cs += crest[j];
                    ++ck;
                }
            }
            rms.push(k ? Math.sqrt(r / k) : 0);
            peak.push(p);
            cr.push(ck ? cs / ck : null);
            if (ch) {
                var pl = 0, pr = 0, rl = 0, rr = 0, m = 0;
                for (var q = a; q < b && q < n; ++q) {
                    pl = Math.max(pl, w.peakL[q]);
                    pr = Math.max(pr, w.peakR[q]);
                    rl += w.rmsL[q] * w.rmsL[q];
                    rr += w.rmsR[q] * w.rmsR[q];
                    ++m;
                }
                ch.pl.push(pl);
                ch.pr.push(pr);
                ch.rl.push(m ? Math.sqrt(rl / m) : 0);
                ch.rr.push(m ? Math.sqrt(rr / m) : 0);
            }
        }
        return { rms: rms, peak: peak, crest: cr, ch: ch };
    }

    // x and width of bar i on the screen's own pixels (a phone has 2 or 3 to a point: finer bars stay sharp)
    function barX(i, step, dpr) {
        return Math.round(i * step * dpr) / dpr;
    }

    function barW(step, dpr) {
        return Math.max(1, Math.round(step * 0.6 * dpr)) / dpr;
    }

    function drawBars(g, W, H, v, col, played, playing, o) {
        var bars = v.rms.length, step = W / bars, bw = barW(step, o.dpr || 1);
        for (var i = 0; i < bars; ++i) {
            var x = barX(i, step, o.dpr || 1), dim = dimOf(i < played, playing);
            if (opts.silence && v.rms[i] <= SILENCE_LEVEL) {
                continue;    // silence: the dotted line of drawMarks
            }
            for (var k = 0; k < o.lay.length; ++k) {
                var h = Math.max(3, Math.round(H * o.lay[k][0][i]));
                var y = "bottom" == o.shape ? H - h : Math.round((H - h) / 2);
                g.fillStyle = paint(col, o, v.rms[i], v.peak[i], dim, o.lay[k][1], false, v.crest[i]);
                pill(g, x, y, bw, h);
            }
        }
    }

    // stereo: the left channel up from the middle, the right one down; o.lay holds [[up 0..1], [down 0..1], alpha]
    function drawStereo(g, W, H, v, col, played, playing, o) {
        var bars = v.rms.length, step = W / bars, bw = barW(step, o.dpr || 1), mid = Math.round(H / 2);
        for (var i = 0; i < bars; ++i) {
            var x = barX(i, step, o.dpr || 1), dim = dimOf(i < played, playing);
            if (opts.silence && v.rms[i] <= SILENCE_LEVEL) {
                continue;
            }
            for (var k = 0; k < o.lay.length; ++k) {
                var up = Math.max(1, Math.round((mid - 1) * o.lay[k][0][i])), down = Math.max(1, Math.round((H - mid - 1) * o.lay[k][1][i]));
                g.fillStyle = paint(col, o, v.rms[i], v.peak[i], dim, o.lay[k][2], false, v.crest[i]);
                g.fillRect(x, mid - 1 - up, bw, up);
                g.fillRect(x, mid + 1, bw, down);
            }
        }
        // "L" and "R" over the start (not before it: the bar's width is the track's length, for seeking and the tooltip)
        if (!opts.lrlabels) {
            return;
        }
        var fs = Math.max(7, Math.min(10, Math.floor(H / 2) - 3));
        g.font = "bold " + fs + "px " + MONO;
        g.textBaseline = "middle";
        g.textAlign = "center";
        [["L", mid / 2], ["R", mid + (H - mid) / 2]].forEach(function (t) {
            g.fillStyle = "rgba(0,0,0,.55)";
            g.fillRect(0, Math.round(t[1] - fs / 2 - 1), fs + 3, fs + 2);
            g.fillStyle = "rgb(" + col.rgb + ")";
            g.fillText(t[0], (fs + 3) / 2, t[1] + 0.5);
        });
    }

    // filled outline around the middle. Theme color: one shape, the played part in the full color (clip);
    // the other colors: the outline as a clip, filled bar by bar in the color of each bar (pixel-aligned
    // rectangles, so no seams and no overlap of the transparent colors)
    function drawContour(g, W, H, v, col, pct, playing, o) {
        var bars = v.rms.length, step = W / bars, px = W * pct / 100;
        function half(f) {
            return Math.max(1, H * f) / 2;
        }
        function outline(fs) {
            g.beginPath();
            g.moveTo(0, H / 2);
            for (var i = 0; i < bars; ++i) {
                g.lineTo(i * step + step / 2, H / 2 - half(fs[i]));
            }
            g.lineTo(W, H / 2);
            for (var j = bars - 1; j >= 0; --j) {
                g.lineTo(j * step + step / 2, H / 2 + half(fs[j]));
            }
            g.closePath();
        }
        function clipped(x, w, fill) {
            g.save();
            g.beginPath();
            g.rect(x, 0, w, H);
            g.clip();
            fill();
            g.restore();
        }
        o.lay.forEach(function (l) {
            if ("theme" == o.color) {
                clipped(px, W - px, function () { g.fillStyle = paint(col, { color: "theme" }, 0, 0, dimOf(false, playing), l[1]); outline(l[0]); g.fill(); });
                clipped(0, px, function () { g.fillStyle = paint(col, { color: "theme" }, 0, 0, 1, l[1]); outline(l[0]); g.fill(); });
                return;
            }
            g.save();
            outline(l[0]);
            g.clip();
            for (var i = 0; i < bars; ++i) {
                var x0 = Math.round(i * step), x1 = Math.round((i + 1) * step);
                g.fillStyle = paint(col, o, v.rms[i], v.peak[i], dimOf(i * step + step / 2 < px, playing), l[1], false, v.crest[i]);
                g.fillRect(x0, 0, Math.max(1, x1 - x0), H);
            }
            g.restore();
        });
    }

    // the flat strip of STRIP_H px: the strength of the color (theme, loudness) or peak to RMS as a color (dynamics)
    function drawStrip(g, W, H, v, col, pct, playing, o) {
        var bars = v.rms.length, step = W / bars, y = Math.round((H - STRIP_H) / 2), px = Math.round(W * pct / 100);
        for (var i = 0; i < bars; ++i) {
            var x0 = Math.round(i * step), x1 = Math.round((i + 1) * step);
            g.fillStyle = paint(col, o, v.rms[i], v.peak[i], dimOf(x1 <= px, playing), 1, true, v.crest[i]);
            g.fillRect(x0, y, Math.max(1, x1 - x0), STRIP_H);
        }
        g.fillStyle = "rgb(" + col.rgb + ")";
        g.fillRect(Math.min(W - 2, Math.max(0, px - 1)), Math.max(0, y - 3), 2, STRIP_H + 6);    // play position
    }

    // silence runs [[from, to], ...] and the loudest point (index in rms[]), for a track of dur seconds
    function marks(w, dur) {
        if (w.marks && w.marks.dur == dur) {
            return w.marks;
        }
        var n = w.rms.length, per = dur > 0 ? dur / n : 0, m = { dur: dur, silence: [], loudest: -1, half: 0 };
        if (per > 0) {
            for (var i = 0; i < n; ++i) {
                if (w.rms[i] > SILENCE_LEVEL) {
                    continue;
                }
                var j = i;
                while (j + 1 < n && w.rms[j + 1] <= SILENCE_LEVEL) {
                    ++j;
                }
                if ((j - i + 1) * per >= SILENCE_SECS) {
                    m.silence.push([i, j]);
                }
                i = j;
            }
            if (dur >= 20) {
                var win = Math.max(1, Math.round(LOUDEST_SECS / per)), sum = 0, best = -1;
                for (var k = 0; k < n; ++k) {
                    sum += w.rms[k] * w.rms[k];
                    if (k >= win) {
                        sum -= w.rms[k - win] * w.rms[k - win];
                    }
                    if (k >= win - 1 && sum > best) {
                        best = sum;
                        m.loudest = k - Math.floor(win / 2);
                    }
                }
                m.half = Math.max(1, Math.floor(win / 2));
            }
        }
        w.marks = m;
        return m;
    }

    function drawMarks(g, W, H, w, col, sh) {
        var m = marks(w, curDuration), n = w.rms.length;
        if (opts.silence) {
            // a fine dotted line on the zero line (the bars are left out there, see drawBars)
            var y = "bottom" == sh ? H - 2 : "strip" == sh ? Math.round(H / 2) : Math.round(H / 2) - 0.75;
            g.fillStyle = "rgba(" + col.rgb + ",.55)";
            m.silence.forEach(function (r) {
                var x0 = Math.round(r[0] * W / n), x1 = Math.round((r[1] + 1) * W / n);
                for (var x = x0 + 2; x < x1 - 1; x += 4) {
                    g.fillRect(x, y, 1.5, 1.5);
                }
            });
        }
        if (opts.loudest && m.loudest >= 0) {
            var x = (m.loudest + 0.5) * W / n;
            g.fillStyle = "strip" == sh ? "rgb(" + col.rgb + ")" : "rgba(" + col.rgb + ",.9)";
            g.beginPath();
            g.moveTo(x - 4, 0);
            g.lineTo(x + 4, 0);
            g.lineTo(x, 5);
            g.closePath();
            g.fill();
        }
    }

    function draw(bar, w, pct, playing) {
        var c = bar.querySelector("canvas.wf-canvas");
        if (!c) {
            c = document.createElement("canvas");
            c.className = "wf-canvas";
            bar.appendChild(c);
        }
        var W = c.clientWidth, H = c.clientHeight;
        if (!W || !H) {
            return;
        }
        var sh = shape(), strip = "strip" == sh;
        var dpr = window.devicePixelRatio || 1;
        var bars = strip ? Math.max(40, Math.min(w.rms.length, Math.floor(W / STRIP_PX)))
            : Math.max(40, Math.floor(W / Math.min(BAR_PX, Math.max(BAR_MIN_PX, W / MIN_BARS))));
        var played = Math.round(bars * Math.min(100, Math.max(0, pct)) / 100);
        var col = colors(bar);
        // contour and strips follow the position to the pixel, the bars per bar
        var at = "contour" == sh || strip ? Math.round(W * Math.min(100, Math.max(0, pct)) / 100) : played;
        var o = { shape: sh, color: color(), layers: opts.layers, scale: opts.scale, loud: w.loud, barheight: barheight(), dpr: dpr };
        o.max = "peakrms" == o.layers ? w.maxPeak : w.max;
        var crest = crestSeries(w);
        o.dyn = dynRange(w);
        var key = [w.max, w.rms.length, w.stereo, W, H, dpr, at, playing, col.rgb, sh, o.color, o.layers, o.scale, o.barheight,
            o.dyn.join(","), w.crestWin, opts.silence, opts.loudest, opts.lrlabels, Math.round(curDuration)].join("|");
        if (key == c.wfKey) {
            return;
        }
        c.wfKey = key;
        if (c.width != Math.round(W * dpr)) {
            c.width = Math.round(W * dpr);
        }
        if (c.height != Math.round(H * dpr)) {
            c.height = Math.round(H * dpr);
        }
        var g = c.getContext("2d");
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, W, H);
        var v = perBar(w, bars, crest);
        if ("stereo" == sh && v.ch) {
            var crestFrac = function (p, r) { return r > SILENCE_LEVEL ? Math.min(1, 20 * Math.log10(Math.max(p, r) / r) / CREST_HEIGHT) : 0; };
            var lv = function (vals, max) { return vals.map(function (x) { return level(x, o.scale, max); }); };
            var m = "peakrms" == o.layers ? w.maxPeak : w.maxRmsLR;
            o.lay = "crest" == o.barheight ? [[v.ch.pl.map(function (p, i) { return crestFrac(p, v.ch.rl[i]); }), v.ch.pr.map(function (p, i) { return crestFrac(p, v.ch.rr[i]); }), 1]]
                : "peakrms" == o.layers ? [[lv(v.ch.pl, m), lv(v.ch.pr, m), PEAK_ALPHA], [lv(v.ch.rl, m), lv(v.ch.rr, m), 1]]
                : [[lv(v.ch.rl, m), lv(v.ch.rr, m), 1]];
        } else if ("crest" == o.barheight) {
            o.lay = [[v.crest.map(function (c) { return null === c ? 0 : Math.min(1, c / CREST_HEIGHT); }), 1]];
        } else {
            var f = function (vals) { return vals.map(function (x) { return level(x, o.scale, o.max); }); };
            o.lay = "peakrms" == o.layers ? [[f(v.peak), PEAK_ALPHA], [f(v.rms), 1]] : [[f(v.rms), 1]];
        }
        if (strip) {
            drawStrip(g, W, H, v, col, pct, playing, o);
        } else if ("stereo" == sh && v.ch) {
            drawStereo(g, W, H, v, col, played, playing, o);
        } else if ("contour" == sh) {
            drawContour(g, W, H, v, col, pct, playing, o);
        } else {
            drawBars(g, W, H, v, col, played, playing, o);
        }
        drawMarks(g, W, H, w, col, sh);
    }

    // "DR12" at the end of the format line; Material only changes the text of that line, so the element is added
    // (and put back if Vue removes it) on every step
    function showDr(w) {
        var dr = w && "ok" == w.state && null !== w.dr && !isNaN(w.dr) ? Math.round(w.dr) : null;
        var techs = document.querySelectorAll(".np-tech, .np-bar-tech");
        for (var i = 0; i < techs.length; ++i) {
            var t = techs[i], el = t.querySelector(".wf-dr");
            if (null === dr || !t.textContent.trim().length) {
                if (el) {
                    el.remove();
                }
                continue;
            }
            if (!el) {
                el = document.createElement("span");
                el.className = "wf-dr";
                el.addEventListener("click", openMenu);
                t.appendChild(el);
            }
            var text = " • DR" + dr;
            var tip = T.dr + " DR" + dr + (null !== w.albumDr ? ", " + T.album + " DR" + w.albumDr : "") +
                (null !== w.drPeak ? ", " + T.peak + " " + fmtDbNum(w.drPeak, 1) : "") +
                (null != w.loudAvg ? "\n" + T.average + " " + fmtDbNum(w.loudAvg, 1) +
                    (null != w.albumLoud ? ", " + T.album + " " + fmtDbNum(w.albumLoud, 1) : "") : "") +
                "\n" + T.measured[w.stereo ? "stereo" : "mono"] + "\n" + T.menu;
            if (el.textContent != text) {
                el.textContent = text;
            }
            if (el.title != tip) {
                el.title = tip;
            }
        }
    }

    // " • −14 dB" at the end of the format line on the Now Playing page: the level at the play position
    function showLevel(w, pct) {
        var techs = document.querySelectorAll(".np-tech");
        var on = opts.livedb && w && "ok" == w.state;
        for (var i = 0; i < techs.length; ++i) {
            var t = techs[i], el = t.querySelector(".wf-lvl");
            if (!on || !t.textContent.trim().length) {
                if (el) {
                    el.remove();
                }
                continue;
            }
            if (!el) {
                el = document.createElement("span");
                el.className = "wf-lvl";
                el.title = T.level;
            }
            if (el.parentNode !== t) {
                t.appendChild(el);
            }
            var idx = Math.min(w.rms.length - 1, Math.max(0, Math.floor(w.rms.length * pct / 100)));
            var text = " • " + fmtDb(w.rms[idx], 0);
            if (el.textContent != text) {
                el.textContent = text;
            }
        }
    }

    // the order at the end of the format line: DR, level
    function arrange() {
        var techs = document.querySelectorAll(".np-tech, .np-bar-tech");
        for (var i = 0; i < techs.length; ++i) {
            var t = techs[i];
            var els = [".wf-dr", ".wf-lvl", ".wf-chain"].map(function (q) { return t.querySelector(q); }).filter(Boolean);
            var kids = t.childNodes, ok = kids.length >= els.length;
            for (var k = 0; ok && k < els.length; ++k) {
                ok = kids[kids.length - els.length + k] === els[k];
            }
            if (!ok) {
                els.forEach(function (e) { t.appendChild(e); });
            }
        }
    }

    // the DR values of the queue and the browse pages. Material's lists are RecycleScrollers (their pool of views
    // is in the same order as the row elements; a grid row holds its covers in item.items) or, for short lists,
    // rows with id "item<index>"
    function drColor(dr) {
        return "hsl(" + Math.round(120 * Math.max(0, Math.min(1, (dr - 5) / 9))) + ",70%,50%)";    // DR5 red .. DR14 green
    }

    function scrollers(vm) {
        return ((vm && vm.$children) || []).filter(function (c) { return Array.isArray(c.pool) && c.$refs && c.$refs.wrapper; });
    }

    // the badge in el (cls: wf-qdr queue, wf-bdr list, wf-gdr cover), or none when dr is null
    function badge(el, cls, dr, where) {
        var b = el.querySelector("." + cls);
        if (null == dr) {
            if (b) {
                b.remove();
            }
            return;
        }
        if (!b) {
            b = document.createElement("span");
            b.className = cls;
        }
        if ("before" == where && b.parentNode !== el) {
            el.insertBefore(b, el.firstChild);
        } else if ("before" != where && b.parentNode !== el) {
            el.appendChild(b);
        }
        var text = "DR" + Math.round(dr);
        if (b.textContent != text) {
            b.textContent = text;
            b.style.color = drColor(dr);
        }
    }

    function removeAll(cls) {
        var all = document.querySelectorAll("." + cls);
        for (var i = 0; i < all.length; ++i) {
            all[i].remove();
        }
    }

    function showDrBadges() {
        if (Date.now() < queueAsked + QUEUE_MS) {
            return;
        }
        queueAsked = Date.now();
        var missing = { track: [], album: [] };
        // the DR of a Material item (album_id:N or track_id:N, maybe with "@idx..."), undefined while asked
        function drOf(item) {
            var m = item && item.id && /^(album|track)_id:(\d+)/.exec("" + item.id);
            if (!m) {
                return null;
            }
            var cache = "album" == m[1] ? albumDr : queueDr, id = +m[2], dr = cache[id];
            if (undefined === dr && missing[m[1]].indexOf(id) < 0) {
                missing[m[1]].push(id);
            }
            return undefined === dr ? null : dr;
        }
        // the queue: the tracks, before their length
        if (!opts.queuedr) {
            removeAll("wf-qdr");
        } else {
            scrollers(findVm(app, "lms-queue")).forEach(function (sc) {
                var views = sc.pool, els = sc.$refs.wrapper.children;
                if (views.length != els.length) {
                    return;
                }
                for (var i = 0; i < views.length; ++i) {
                    var view = views[i], item = view.item, time = els[i].querySelector(".pq-time");
                    if (!time) {
                        continue;
                    }
                    var id = item && item.isLocal && view.nr && view.nr.used ? parseInt(("" + item.key).split(".")[0], 10) : NaN;
                    var dr = id > 0 ? queueDr[id] : undefined;
                    if (id > 0 && undefined === dr && missing.track.indexOf(id) < 0) {
                        missing.track.push(id);
                    }
                    badge(time, "wf-qdr", undefined === dr ? null : dr, "before");
                }
            });
        }
        // the browse pages: the tracks, and the album on its own page and its "More info" page
        if (!opts.browsedr) {
            removeAll("wf-bdr");
        } else {
            var browse = findVm(app, "lms-browse");
            var exact = function (id, kind) {    // album_id:N or track_id:N (Material may add "@idx..."), not "album_id:N.3"
                var m = id && new RegExp("^" + kind + "_id:(\\d+)(?:@idx\\d+)?$").exec("" + id);
                return m ? +m[1] : null;
            };
            var albumOf = function (id) {
                var dr = albumDr[id];
                if (undefined === dr && missing.album.indexOf(id) < 0) {
                    missing.album.push(id);
                }
                return undefined === dr ? null : dr;
            };
            var trackRow = function (row, item) {
                var id = exact(item && item.id, "track"), dr = null;
                if (null !== id) {
                    dr = queueDr[id];
                    if (undefined === dr && missing.track.indexOf(id) < 0) {
                        missing.track.push(id);
                    }
                }
                var time = row.querySelector(".browse-time");
                if (time) {
                    badge(time, "wf-bdr", undefined === dr ? null : dr, "before");
                }
            };
            var rows = [];    // [element, item] of every row on the page
            var scs = scrollers(browse);
            scs.forEach(function (sc) {
                var views = sc.pool, els = sc.$refs.wrapper.children;
                if (views.length != els.length) {
                    return;
                }
                for (var i = 0; i < views.length; ++i) {
                    var item = views[i].nr && views[i].nr.used ? views[i].item : null;
                    if (item && !Array.isArray(item.items)) {    // (a grid row holds covers: an overview, no DR)
                        rows.push([els[i], item]);
                    }
                }
            });
            if (browse && !scs.length && Array.isArray(browse.items) && browse.$el && browse.$el.querySelector) {
                for (var k = 0; k < browse.items.length; ++k) {
                    var row = browse.$el.querySelector("#item" + k);
                    if (row) {
                        rows.push([row, browse.items[k]]);
                    }
                }
            }
            rows.forEach(function (r) {
                trackRow(r[0], r[1]);
            });
            // the page of an album (its tracks are listed): the album DR after the title in the header
            var cur = browse && browse.current, album = cur ? exact(cur.id, "album") : null;
            var items = (browse && Array.isArray(browse.items)) ? browse.items : [];
            var isAlbumPage = null !== album && items.some(function (it) { return null !== exact(it && it.id, "track"); });
            var titles = browse && browse.$el && browse.$el.querySelectorAll ? browse.$el.querySelectorAll(".subtoolbar-title") : [];
            for (var t = 0; t < titles.length; ++t) {
                badge(titles[t], "wf-bdr", isAlbumPage ? albumOf(album) : null, "after");
            }
            // its "More info" page: the lines are album_id:N.<n>; the album DR only after "Album: <the title of the album>"
            var info = null;
            items.forEach(function (it) {
                var m = it && it.id && /^album_id:(\d+)\.\d+$/.exec("" + it.id);
                if (m) {
                    info = +m[1];
                }
            });
            // the title of the page, with and without " (year)" (Material adds the year to the title of an album)
            var head = browse && browse.headerTitle ? ("" + browse.headerTitle).trim() : "";
            var heads = head.length ? [head, head.replace(/\s*\(\d{4}\)$/, "")] : [];
            rows.forEach(function (r) {
                var title = r[0].querySelector(".v-list__tile__title");
                if (!title) {
                    return;
                }
                var text = (r[1] && r[1].title ? ("" + r[1].title).replace(/<[^>]*>/g, "") : "").trim();
                var isAlbumLine = null !== info && heads.some(function (h) { return h.length && text.length > h.length && text.slice(-h.length - 2) == ": " + h; });
                badge(title, "wf-bdr", isAlbumLine ? albumOf(info) : null, "after");
            });
        }
        removeAll("wf-gdr");    // (covers had a badge in 0.6.10.11)
        if ((missing.track.length || missing.album.length) && !queueBusy) {
            queueBusy = true;
            var tracks = missing.track.slice(0, QUEUE_BATCH), albums = missing.album.slice(0, QUEUE_BATCH);
            var cmd = ["waveform", "drs"];
            if (tracks.length) {
                cmd.push("track_ids:" + tracks.join(","));
            }
            if (albums.length) {
                cmd.push("album_ids:" + albums.join(","));
            }
            lmsCommand("", cmd).then(function (resp) {
                var res = (resp && resp.data && resp.data.result) || {}, got = res.drs || {}, alb = res.album_drs || {};
                tracks.forEach(function (id) {
                    queueDr[id] = undefined === got[id] ? null : +got[id];
                });
                albums.forEach(function (id) {
                    albumDr[id] = undefined === alb[id] ? null : +alb[id];
                });
            }).catch(function () {}).then(function () {
                queueBusy = false;
                queueAsked = 0;
            });
        }
    }

    // ---------------------------------------------------------------- the signal chain (setting "chain")
    // ["waveform","chain"] for the current player: asked when the track or the player changes, every CHAIN_MS, and
    // every CHAIN_OPEN_MS while the overview is open. A mark after the DR value (✓ / ⚠) opens it.
    function askChain(cur) {
        var player = np && np.$store && np.$store.state && np.$store.state.player;
        if (!opts.chain || !player) {
            chainData = null;
            closeChain();
            return;
        }
        var key = player.id + "|" + (cur && cur.url);
        if (key != chainKey) {
            chainKey = key;
            chainAsked = 0;
        }
        if (chainBusy || Date.now() < chainAsked + (chainEl ? CHAIN_OPEN_MS : CHAIN_MS)) {
            return;
        }
        chainAsked = Date.now();
        chainBusy = true;
        var asked = key;
        lmsCommand(player.id, ["waveform", "chain"]).then(function (resp) {
            var c = resp && resp.data && resp.data.result && resp.data.result.chain;
            if (asked == chainKey) {
                chainData = c && !c.error ? c : null;
                if (chainEl) {
                    renderChain();
                }
            }
        }).catch(function () {}).then(function () {
            chainBusy = false;
        });
    }

    function activeWarnings() {
        return ((chainData && chainData.warnings) || []).filter(function (w) { return !w.ignored; });
    }

    function chainLevel() {
        var w = activeWarnings()[0];
        return w ? w.level : "ok";
    }

    // a kind of warning ignored for this player, or no longer (kept on the server)
    function ignoreWarning(code, on) {
        var player = np && np.$store && np.$store.state && np.$store.state.player;
        if (!player) {
            return;
        }
        (chainData && chainData.warnings || []).forEach(function (w) {
            if (w.code == code) {
                w.ignored = on ? 1 : 0;    // at once on screen; the next answer confirms it
            }
        });
        renderChain();
        lmsCommand(player.id, ["waveform", "chainignore", "code:" + code, "on:" + (on ? 1 : 0)]).catch(function () {}).then(function () {
            chainAsked = 0;
        });
    }

    function showChainDot() {
        var techs = document.querySelectorAll(".np-tech");
        for (var i = 0; i < techs.length; ++i) {
            var t = techs[i], el = t.querySelector(".wf-chain");
            if (!opts.chain || !chainData || !t.textContent.trim().length) {
                if (el) {
                    el.remove();
                }
                continue;
            }
            if (!el) {
                el = document.createElement("span");
                el.className = "wf-chain";
                el.addEventListener("click", openChain);
            }
            if (el.parentNode !== t) {
                t.appendChild(el);
            }
            var lv = chainLevel(), text = LINE_ICONS[lv];
            var first = activeWarnings()[0];
            var tip = T.chain.title + ": " + ("ok" == lv ? T.chain.ok : warnText(first).text);
            if (el.textContent != text) {
                el.textContent = text;
            }
            if (el.title != tip) {
                el.title = tip;
            }
            el.className = "wf-chain wf-chain-" + lv;
        }
    }

    function closeChain() {
        if (chainEl) {
            chainEl.remove();
            chainEl = null;
        }
    }

    function openChain(ev) {
        ev.preventDefault();
        ev.stopPropagation();
        closeMenu();
        if (chainEl) {
            closeChain();
            return;
        }
        var d = dialog("wf-chain-root", closeChain);
        chainEl = d.root;
        chainTheme = d.theme;
        renderChain();
        chainAsked = 0;    // fresh data (and the receiver's status) while it is open
    }

    // an empty dialog as Material's own: its Vuetify markup inside the app (so the theme applies), with the overlay.
    // A click beside it closes it; Vuetify gives the content pointer-events: none, so that click lands on the overlay.
    // Only when it also started outside, so selecting text and letting go beside it does not close it
    function dialog(cls, onClose) {
        var appEl = document.querySelector("[data-app]") || document.querySelector(".application") || document.querySelector(".v-application");
        var theme = appEl && appEl.classList && appEl.classList.contains("theme--light") ? "theme--light" : "theme--dark";
        var root = node("div", cls + (appEl ? "" : " wf-chain-own-colors"));
        root.appendChild(node("div", "v-overlay v-overlay--active"));
        var content = node("div", "v-dialog__content v-dialog__content--active");
        root.appendChild(content);
        var downOutside = false;
        var outside = function (e) {
            return !(e.target.closest && e.target.closest(".v-dialog"));
        };
        root.addEventListener("mousedown", function (e) {
            downOutside = outside(e);
        });
        root.addEventListener("touchstart", function (e) {
            downOutside = outside(e);
        }, { passive: true });
        root.addEventListener("click", function (e) {
            if (downOutside && outside(e)) {
                e.preventDefault();
                e.stopPropagation();
                onClose();
            }
        });
        (appEl || document.body).appendChild(root);
        return { root: root, content: content, theme: theme };
    }

    function node(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) {
            e.className = cls;
        }
        if (undefined !== text && null !== text) {
            e.textContent = "" + text;
        }
        return e;
    }

    // a text of the chain: "lossy" in orange (the color of a warning), "lossless" as it is, and the dots between the
    // items a little larger (in Roboto the middle dot is very small; drawn as a circle, the "·" stays for copying)
    function chainText(tag, cls, text) {
        var e = node(tag, cls);
        ("" + text).split(/(\blossless\b|\blossy\b|\u00b7)/).forEach(function (t, i) {
            if (t) {
                e.appendChild(node("span", !(i % 2) ? "" : "\u00b7" == t ? "wf-sep" : "wf-" + t, t));
            }
        });
        return e;
    }

    // Material Icons (Material Skin loads the font): status and the steps of the chain
    var ICONS = { ok: "\ue86c", info: "\ue88e", warn: "\ue002", error: "\ue000", close: "\ue5cd", heard: "\ue310", gets: "\ue890" };

    // in the format line: outlined, as Material's own mark there (transcoding)
    var LINE_ICONS = { ok: "\ue92d", info: "\ue88f", warn: "\uf083", error: "\ue001" };

    var FORMATS = { flc: "FLAC", alc: "ALAC", alcx: "ALAC", mp4x: "AAC", wav: "WAV", aif: "AIFF", pcm: "PCM", mp3: "MP3", aac: "AAC", mp4: "AAC", ogg: "Ogg Vorbis",
        ops: "Opus", ogf: "Ogg FLAC", wma: "WMA", ape: "APE", wvp: "WavPack", dsf: "DSF", dff: "DFF" };

    function fmtFormat(f) {
        return f ? FORMATS[f] || ("" + f).toUpperCase() : "?";
    }

    function fmtNum(n, d) {
        var s = (+n).toFixed(d);
        return T.comma ? s.replace(".", ",") : s;
    }

    function fmtRate(r) {
        r = +r;
        return r ? (r % 1000 ? fmtNum(r / 1000, 1) : fmtNum(r / 1000, 0)) + "\u00a0kHz" : "";
    }

    // (a number and its unit stay on one line: a no-break space between them)
    function fmtGain(db) {
        db = +db;
        return (db < 0 ? "−" : db > 0 ? "+" : "") + fmtNum(Math.abs(db), 1) + "\u00a0dB";
    }

    function fmtKbps(b) {
        b = +b;
        return b > 0 ? Math.round(b > 10000 ? b / 1000 : b) + "\u00a0kb/s" : "";
    }

    // the bridge's <mode> in words: "flc,r:44100,s:24,flow" -> "FLAC · 24 bit / 44,1 kHz" (flow is said elsewhere)
    function fmtMode(m) {
        var parts = ("" + (m || "auto")).split(","), codec = parts[0].split(":")[0], rate = null, max = false, bits = null;
        parts.slice(1).forEach(function (x) {
            var r = /^r:(-?)(\d+)$/.exec(x), z = /^s:(\d+)$/.exec(x);
            if (r) {
                max = "-" == r[1];
                rate = +r[2];
            } else if (z) {
                bits = +z[1];
            }
        });
        var C = T.chain, name = { auto: C.modeAuto, thru: C.modeThru, flc: "FLAC", pcm: "PCM", wav: "WAV", aif: "AIFF", mp3: "MP3", aac: "AAC" }[codec] || codec;
        var tech = [bits ? bits + "\u00a0bit" : "", rate ? (max ? C.max + " " : "") + fmtRate(rate) : ""].filter(Boolean).join(" / ");
        return tech ? name + " \u00b7 " + tech : name;
    }

    // lossy formats have no bit depth (Lyrion and SqueezeDSP may still give one)
    var LOSSY = { mp3: 1, aac: 1, mp4: 1, mp4x: 1, ogg: 1, ops: 1, wma: 1 };

    function fmtTech(o) {
        return [fmtFormat(o.format), [o.bits && !LOSSY[o.format] ? o.bits + "\u00a0bit" : "", fmtRate(o.rate)].filter(Boolean).join(" / ")].filter(Boolean).join(" \u00b7 ");
    }

    // the text and the advice of a warning, with its values filled in
    function warnText(w) {
        var a = (w && w.args) || {}, t = T.chain.warn[w && w.code] || [w && w.code, ""];
        // a value stays on the line of the word before it ("op 3."), and so does the last word ("bedoeld is."):
        // never one short word alone on the next line
        var fill = function (s) {
            return ("" + s).replace(/ \{(\w+)\}/g, "\u00a0{$1}").replace(/ (\S+)$/, "\u00a0$1").replace(/\{(\w+)\}/g, function (m, k) {
                var v = a[k];
                if ((undefined === v || null === v) && !("bal" == k || "side" == k || "abs" == k)) {
                    return "?";
                }
                if ("bal" == k || "side" == k || "abs" == k) {    // SqueezeDSP's engine: + lowers the left channel, - the right one (its help text says it the other way round; tested on hal 29 Dec 2026)
                    var b = +a.balance || 0;
                    return "bal" == k ? fmtGain(b) : "abs" == k ? fmtGain(Math.abs(b)).replace(/^\+/, "") : b > 0 ? T.chain.left : T.chain.right;
                }
                if ("from" == k || "to" == k) {
                    return /^\d+$/.test("" + v) ? (+v >= 1000 ? fmtRate(v) : v) : fmtFormat(v);
                }
                if ("rate" == k || "max" == k) {
                    return fmtRate(v);
                }
                return "" + v;
            });
        };
        return { text: fill(t[0]), fix: t[1] ? fill(t[1]) : "" };
    }

    function chainBlocks(c) {
        var C = T.chain, f = c.file || {}, s = c.stream || {}, l = c.lms || {}, d = c.dsp || {}, p = c.player || {};
        var b = c.bridge, a = c.amp, through = "squeezedsp" == c.route, blocks = [];
        var rgNames = C.rgModes;
        // in a sync group Lyrion makes one stream by the master: its rule, SqueezeDSP and ReplayGain (the volume is each player's own)
        var sy = c.sync || null, from = sy && !+sy.is_master && sy.master ? C.syncFrom.replace("{name}", sy.master) : null;
        var syncLine = sy && +sy.is_master ? C.syncGroup.replace("{names}", sy.others || "?") : null;    // (a player that plays along: its note says it)
        blocks.push({ key: "file", title: C.blocks.file, lines: f.format ? [fmtTech(f), fmtKbps(f.bitrate), undefined != f.dr ? "DR" + Math.round(f.dr) : null,
            f.remote ? C.stream : null] : [C.nothing], tag: LOSSY[f.format] ? C.lossy : null });
        // Lyrion's settings for the player: it only sends the ReplayGain value and the volume, the player (for Lyrion: the
        // bridge) applies them to the decoded sound, after SqueezeDSP; a dashed line goes from them to that step
        // (only the kinds of setting: the values are where they are applied)
        blocks.push({ key: "lms", title: "Lyrion", lines: [C.rg + ": " + (rgNames[l.rg_mode] || rgNames[0]) + (from ? " (" + from + ")" : ""), C.volume], set: true, linkFrom: true });
        if (through) {
            var dl = (from ? [from] : []).concat([+d.on ? C.dspOn : C.dspOff]);
            if (+d.on) {
                dl.push(C.rg + ": " + (+d.rg ? C.on + " (" + (rgNames[d.rg_mode] || "?") + ")" : C.off));
                if (+d.preamp) {
                    dl.push("Preamp");
                }
                if (d.fir) {
                    dl.push(+d.roomeq ? "Room EQ" : "FIR " + d.fir);
                }
                if (+d.peq) {
                    dl.push("PEQ");
                }
                if (+d.loudness) {
                    dl.push("Loudness");
                }
                if (+d.balance) {
                    dl.push(C.balance + " (" + C.softer[+d.balance > 0 ? "l" : "r"] + ")");    // the engine only lowers a channel: + the left one
                }
                if (+d.width) {
                    dl.push(C.width);
                }
                if (d.crossfeed) {
                    dl.push("Crossfeed");
                }
                if (+d.delay) {
                    dl.push(C.delay);
                }
            }
            blocks.push({ key: "dsp", title: "SqueezeDSP", lines: dl, set: true });
        }
        if (s.format) {
            var f0 = c.file || {}, rate0 = +s.rate || (+f0.rate && +p.max_rate ? Math.min(+f0.rate, +p.max_rate) : +f0.rate);
            var st = { format: s.format, rate: rate0, bits: s.bits_dsp || s.bits };    // (rate: Lyrion does not always give the stream's)
            // the bitrate only when it is real: passed on unchanged = the file's; measured from the bytes the player
            // received; PCM worked out exactly; MP3/AAC the set bitrate. Lyrion's guess for a FLAC it makes (half of
            // PCM) is not shown: after SqueezeDSP it is often less than half the real one; "measuring" until measured
            var pcmOut = /^(pcm|wav|aif)$/.test(s.format), kb;
            if (!s.transcoded && !through) {
                kb = fmtKbps((c.file || {}).bitrate || s.bitrate) || null;    // passed on as it is: the file's own
            } else if (s.bitrate_measured) {
                kb = fmtKbps(s.bitrate_measured) + " (" + C.measured + ")";
            } else if (pcmOut && s.rate && st.bits) {
                kb = fmtKbps(s.rate * st.bits * 2);
            } else if (LOSSY[s.format]) {
                kb = fmtKbps(s.bitrate) || null;
            } else {
                kb = C.measuring;
            }
            // the stream is the output of the step that makes it: SqueezeDSP, or Lyrion (no step of its own)
            // (SqueezeDSP decodes every track and encodes it again, its rule mp3-mp3: lame --decode | SqueezeDSP --formatout=MP3,
            // also when Lyrion calls it not converted because the format stays the same)
            // passed on as it is (bit-perfect or not) is no processing: then it is the line of Lyrion's step, without "Processing"
            var mk = blocks.filter(function (bk) { return bk.key == (through ? "dsp" : "lms"); })[0];
            if (!through && !s.transcoded) {
                // passed on as it is (the file's format): nothing to say, unless nothing changes it at all
                mk.plain = lmsAfter(c).ops.length ? null : [C.bitPerfect];
            } else {
                mk.out = [streamSteps(c, st), kb];
            }
        }
        if (!b) {
            // the volume: digital in the player, or (fixed output) on the amplifier
            // what Lyrion's volume slider does: scale the signal digitally in the player, or nothing (a fixed output: the
            // amplifier's knob sets the volume and the signal stays bit-perfect)
            // (only a fixed output is shown; digital volume in a player is the usual case and harmless)
            // the physical player (dimmed), then as processing what it applies of Lyrion's settings, with the values
            var la = lmsAfter(c), fixed = "0" == "" + p.dvc ? C.fixedVol.replace("{amp}", (a && a.name) || C.ampWord) : null;
            // a volume that changes nothing (100%) goes with what the player gets, as a bridge's
            var pVol = !fixed && !la.digital && undefined != p.volume && null !== p.volume ? C.volume.toLowerCase() + "\u00a0" + Math.abs(Math.round(+p.volume)) + "%" : null;
            blocks.push({ key: "player", title: C.blocks.player, lines: [p.name, p.model_name || p.model, p.max_rate ? C.max + " " + fmtRate(p.max_rate) : null, fixed, syncLine],
                dim: true, out: la.ops.length ? [la.ops.join(" \u00b7 ")] : null, linkTo: la.ops.length ? "out" : pVol ? "gets" : null, volGets: pVol });
        }
        if (b) {
            var devName = (a && a.name) || b.friendly_name || b.name || C.blocks.device;
            var bp = [C.asPlayer + " \u2018" + p.name + "\u2019", p.max_rate ? C.max + " " + fmtRate(p.max_rate) : null, syncLine], bo, bl = [];
            // the volume Lyrion passes on goes with what the device gets ("Denon krijgt: ... · volume 20%"), not knowing it: said here
            var known = undefined != p.volume && null !== p.volume, vol = known ? null : C.passVol.replace("{dev}", devName), volGets = null;
            if ("airplay" == b.type) {
                bo = { out: packTo(bridgeOut(c)) };
                bl.push("1" == b.volume_mode ? null : "0" == "" + b.volume_mode ? C.volCtl + "\u00a0" + C.volIgnored.replace("{dev}", devName) : vol);    // 1: digital in the bridge, a processing    // 0 ignored, 1 the bridge scales the audio (shown), 2 the device's volume (usual: not shown)
            } else {
                bo = bridgeOut(c);
                bo.out = bo.thru ? C.native : "auto" == ("" + (b.mode || "")).split(",")[0] ? C.modeAuto : packTo(bo, /\bflow\b/.test(b.mode || ""));
                bl.push(/\bflow\b/.test(b.mode || "") ? C.gaplessFlow : "0" == b.accept_nexturi ? C.gaplessOff : C.gaplessNext,
                    "-1" == b.volume_on_play ? C.volCtl + "\u00a0" + C.volIgnored.replace("{dev}", devName) : vol);    // ignored (shown), or passed to the device's own volume (usual: not shown)
            }
            if (known && ("airplay" == b.type ? "2" == "" + b.volume_mode : "-1" != b.volume_on_play)) {
                volGets = C.volume.toLowerCase() + "\u00a0" + Math.abs(Math.round(+p.volume)) + "%";
            }
            // what it applies of Lyrion's settings is processing, with the values, before its packing (the line from
            // Lyrion comes to it; to the volume passed on to the device when it applies nothing); "thru": its warning
            var bla = lmsAfter(c);
            blocks.push({ key: "bridge", title: "airplay" == b.type ? C.blocks.airplay : C.blocks.upnp, props: bp, lines: bl, set: true, lossy: "airplay" != b.type && !bo.thru && !!LOSSY[bo.format],
                out: [bla.ops.length ? bla.ops.join(" \u00b7 ") + "\u00a0\u2192 " + bo.out : bo.out], linkTo: bla.ops.length ? "out" : volGets ? "gets" : "lines", volGets: volGets });
            if (!a) {    // the device the bridge sends to (with a receiver set, its step says it)
                blocks.push({ key: "device", title: C.blocks.device, lines: [b.friendly_name || b.name, "airplay" == b.type ? C.airplayDevice : C.upnpDevice] });
            }
        }
        if (a) {
            var al = b ? [(b.friendly_name || b.name) + " (" + ("airplay" == b.type ? C.airplayDevice : C.upnpDevice) + ")"] : [];
            if (a.pending) {
                al.push(C.asking);
            } else if (a.error) {
                al.push(C.unreachable);
            } else if ("STANDBY" == a.power) {
                al.push(C.standby);
            } else {
                al.push(C.input + " " + (a.input || "?"));
                al.push(C.volume + "\u00a0" + (undefined != a.volume_db && null !== a.volume_db ? fmtGain(a.volume_db) : "min") + (a.mute ? " (" + C.muted + ")" : ""));
                al.push(a.mode || "?");
                if (!/^(PURE DIRECT|DIRECT)$/.test(a.mode || "")) {
                    al.push("MultEQ " + (a.multeq || "?"), "Dyn. EQ " + (a.dyneq || "?"), "Dyn. Vol " + (a.dynvol || "?"));
                }
            }
            blocks.push({ key: "amp", title: a.name || C.blocks.amp, lines: al });
        }
        var level = {};
        // (Lyrion's ReplayGain is shown at the player, or the bridge)
        var blockOf = function (w) { return b && ("player" == w.block || "lms" == w.block) ? "bridge" : "lms" == w.block ? "player" : "stream" == w.block ? (through ? "dsp" : "lms") : w.block; };
        (c.warnings || []).filter(function (w) { return !w.ignored; }).forEach(function (w) {
            var rank = { error: 3, warn: 2, info: 1 }, cur = level[blockOf(w)];
            if (!cur || rank[w.level] > rank[cur]) {
                level[blockOf(w)] = w.level;
            }
        });
        blocks.forEach(function (bk) {
            bk.lossy = bk.lossy || ("file" == bk.key ? !!LOSSY[f.format] : "lms" == bk.key ? !through && !!s.transcoded && !!LOSSY[s.format] : "dsp" == bk.key && !!LOSSY[s.format]);
            bk.level = level[bk.key] || "ok";
            bk.warnings = (c.warnings || []).filter(function (w) { return blockOf(w) == bk.key; });
        });
        if (blocks.length > 1) {
            var last = blocks[blocks.length - 1], br = blocks.filter(function (bk) { return bk.volGets; })[0];
            last.heard = heard(c);
            if (last.heard && br && br.volGets) {
                last.heard.gets += " \u00b7 " + br.volGets;
                last.linkGets = true;
            }
        }
        return blocks;
    }

    // what the last step gets: the stream, or what the bridge makes of it
    // every item after a bullet starts with a capital ("max. 96 kHz" -> "Max. 96 kHz"), but only when its first word is all
    // small letters: names with their own spelling ("tvOS Player", "iPhone") and units ("kb/s") stay as they are
    function capital(t) {
        t = "" + t;
        var w = /^[^\s\u00a0:.,(]+/.exec(t);
        return w && w[0] == w[0].toLowerCase() && /^[a-z\u00e0-\u00ff]/.test(t) && !/^(kb\/s|kHz)/.test(t) ? t.charAt(0).toUpperCase() + t.slice(1) : t;
    }

    // what SqueezeDSP does to the sound, by name (what is on in its settings), or null when nothing
    function dspOps(d, withValues) {
        var C = T.chain, ops = [];
        if (d.fir) {
            ops.push((+d.roomeq ? "Room EQ" : "FIR") + (withValues && 100 != d.fir_strength ? "\u00a0" + d.fir_strength + "%" : ""));
        }
        if (+d.peq) {
            ops.push("PEQ" + (withValues ? "\u00a0" + +d.peq + "\u00a0" + C.bands : ""));
        }
        if (+d.rg) {
            var g = withValues && undefined != d.rg_applied && null !== d.rg_applied;
            ops.push("ReplayGain" + (g ? "\u00a0" + fmtGain(+d.rg_applied) + (C.rgFrom[d.rg_from] ? " (" + C.rgFrom[d.rg_from] + ")" : "") : ""));
        }
        if (+d.loudness) {
            ops.push("Loudness" + (withValues && d.loudness_level ? "\u00a0" + fmtNum(+d.loudness_level, +d.loudness_level % 1 ? 1 : 0) + "\u00a0dB" : ""));
        }
        if (+d.preamp) {
            ops.push("Preamp" + (withValues ? "\u00a0" + fmtGain(+d.preamp) : ""));
        }
        if (+d.balance) {    // the engine only lowers a channel: + the left one, - the right one
            ops.push(C.balance + (withValues ? " " + C.side[+d.balance > 0 ? "l" : "r"] + "\u00a0" + fmtGain(-Math.abs(+d.balance)) : ""));
        }
        if (+d.width) {
            ops.push(C.width + (withValues ? "\u00a0" + +d.width : ""));
        }
        if (d.crossfeed) {
            ops.push("Crossfeed" + (withValues ? " " + d.crossfeed : ""));
        }
        if (+d.delay) {
            ops.push(C.delay + (withValues ? "\u00a0" + fmtNum(+d.delay, 1) + "\u00a0ms" : ""));
        }
        return ops.length ? ops.map(capital) : null;    // each after a bullet: a capital ("Balans +3,0 dB")
    }

    // what happens to the stream, in order: "decoded → Room EQ · ReplayGain → re-encoded (lossy)", "bit-perfect" when
    // it goes as it is; lossless packing is "repacked", lossy is "re-encoded" (it loses information again)
    // a package in one go, without bullets inside: "FLAC 24 bit / 44,1 kHz" (the bullets separate the steps)
    function fmtPack(o) {
        return [fmtFormat(o.format), [o.bits && !LOSSY[o.format] ? o.bits + "\u00a0bit" : "", fmtRate(o.rate)].filter(Boolean).join(" / ")].filter(Boolean).join(" ");
    }

    // how something is packed again: "repacked (lossless) to FLAC 24 bit / 44,1 kHz", "re-encoded and packed (lossy) to MP3",
    // or for PCM "decoded to PCM 24 bit / 44,1 kHz" (unpacked, not packed again); flow: "... into one continuous stream: FLAC ..."
    function packTo(o, flow) {
        var C = T.chain, how = /^(pcm|wav|aif)$/.test(o.format) ? C.decoded : LOSSY[o.format] ? C.reencoded : C.repacked;
        return how + " " + (flow ? C.flowInto + ": " : C.to + " ") + fmtPack(o);
    }

    // what happens to the stream, in order, the result at the end: "Room EQ · ReplayGain -> repacked (lossless)
    // to FLAC 24 bit / 44,1 kHz"; "bit-perfect: FLAC 16 bit / 44,1 kHz" when it goes as it is
    function streamSteps(c, st) {
        var C = T.chain, s = c.stream || {}, through = "squeezedsp" == c.route;
        if (!through && !s.transcoded) {
            return C.bitPerfect;
        }
        if (through) {
            var ops = +(c.dsp || {}).on ? dspOps(c.dsp, true) : null;    // off (bypass): its settings are not applied
            return [ops ? ops.join(" \u00b7 ") : C.nothingApplied, packTo(st)].join("\u00a0\u2192 ");    // the arrow stays at the end of a line
        }
        var prog = c.route && !/^(native|unknown|other)$/.test(c.route) ? c.route : null;
        return packTo(st) + (prog ? " (" + prog + ")" : "");
    }

    // what the bridge sends on to the device: the format, rate and bits of its setting (<mode>; AirPlay: 16/44.1)
    function bridgeOut(c) {
        var s = c.stream || {}, b = c.bridge, f = c.file || {};
        var o = { format: s.format, rate: +s.rate || +f.rate, bits: +(s.bits_dsp || s.bits) };
        if ("airplay" == b.type) {
            return { format: "1" == b.alac_encode ? "alc" : "pcm", rate: 44100, bits: 16 };
        }
        var parts = ("" + (b.mode || "thru")).split(","), codec = parts[0].split(":")[0];
        if ({ flc: 1, pcm: 1, wav: 1, aif: 1, mp3: 1, aac: 1 }[codec]) {
            o.format = codec;
        }
        parts.slice(1).forEach(function (x) {
            var r = /^r:(-?)(\d+)$/.exec(x), z = /^s:(\d+)$/.exec(x);
            if (r) {
                o.rate = "-" == r[1] && o.rate ? Math.min(o.rate, +r[2]) : +r[2];
            } else if (z && "mp3" != o.format && "aac" != o.format) {
                o.bits = +z[1];
            }
        });
        o.thru = "thru" == codec;
        return o;
    }

    // what changes the samples after Lyrion sent them, by Lyrion's settings: its ReplayGain (not 0 dB; not in a UPnP
    // bridge that passes the stream on as it is), and a digital volume below 100% (in the player, or in an AirPlay bridge
    // that scales the audio; a fixed output or a UPnP bridge leaves the volume to the amplifier or the device)
    function lmsAfter(c) {
        var C = T.chain, l = c.lms || {}, p = c.player || {}, b = c.bridge, ops = [], hear = [];
        var rg = +l.rg_mode && undefined != l.rg_applied && null !== l.rg_applied && 0 != +l.rg_applied && !(b && "airplay" != b.type && bridgeOut(c).thru);
        var vol = undefined != p.volume && null !== p.volume ? Math.abs(Math.round(+p.volume)) : 100;
        var digital = vol < 100 && (b ? "airplay" == b.type && "1" == "" + b.volume_mode : "0" != "" + p.dvc);
        if (rg) {
            ops.push("ReplayGain\u00a0" + fmtGain(+l.rg_applied) + (C.rgDefault[l.rg_default] ? " (" + C.rgDefault[l.rg_default] + ")" : ""));
            hear.push("ReplayGain\u00a0" + fmtGain(+l.rg_applied) + " (Lyrion)");
        }
        if (digital) {
            ops.push(C.volume + "\u00a0" + vol + "% (" + C.digital + ")");
            hear.push(C.volume + "\u00a0" + vol + "% (" + C.digital + ")");
        }
        return { ops: ops, hear: hear, rg: rg, digital: digital };
    }

    // what the last step gets, by its weakest link (as Lyrion's maintainer put it: show what limits the quality):
    // the format, bits and rate of what arrives, the rate never above the file's, and every lossy step on the way
    // with its bitrate (an MP3 sent on as FLAC is still an MP3); "lossless" when there is none
    function heard(c) {
        var C = T.chain, f = c.file || {}, s = c.stream || {}, b = c.bridge, through = "squeezedsp" == c.route;
        if (!s.format) {
            return null;
        }
        var o = { format: s.format, rate: +s.rate, bits: +(s.bits_dsp || s.bits) }, lossy = [];
        if (LOSSY[f.format]) {
            lossy.push(fmtFormat(f.format) + (f.bitrate ? " " + fmtKbps(f.bitrate) : ""));
        }
        if (LOSSY[s.format] && (s.transcoded || through)) {
            lossy.push(fmtFormat(s.format) + (s.bitrate ? " " + fmtKbps(s.bitrate) : ""));
        }
        if (b) {
            o = bridgeOut(c);
            if (LOSSY[o.format] && !o.thru) {
                lossy.push(fmtFormat(o.format));
            }
        }
        // the content: the source's quality, never better than the weakest link (a lossy step: its format and bitrate;
        // the rate never above the file's or the delivered one), and what SqueezeDSP does to it
        var rate = Math.min(+f.rate || o.rate, o.rate || +f.rate);
        var dsd = /^(dsf|dff)$/.test(f.format || "");    // 1 bit at 2.8 MHz and more: the PCM made of it is what counts
        var hear = lossy.length ? lossy[0] + " (" + C.lossy + ")"
            : fmtTech({ format: "", bits: dsd ? o.bits : +f.bits || o.bits, rate: dsd ? o.rate : rate }).replace(/^\?\s*\u00b7\s*/, "")
              + " (" + C.lossless + (dsd ? ", DSD \u2192 PCM" : "") + ")";
        // what changes the sound on the way: SqueezeDSP's parts (when it is on), and Lyrion's own ReplayGain
        var ops = (through && +(c.dsp || {}).on ? dspOps(c.dsp, true) : null) || [];
        // Lyrion's ReplayGain and a digital volume, in the player or the bridge; with SqueezeDSP's ReplayGain on too (twice,
        // its warning says it) Lyrion's goes right after it, so the two are seen together
        var la = lmsAfter(c), lh = la.hear.slice(), at = -1;
        if (la.rg) {
            var lrg = lh.shift();
            for (var i = 0; i < ops.length; i++) {
                if (/^ReplayGain/.test(ops[i])) {
                    at = i;
                }
            }
            ops.splice(at >= 0 ? at + 1 : ops.length, 0, lrg);
        }
        ops = ops.concat(lh);
        var a = c.amp;
        if (a && a.ok && !a.error && !a.pending && "STANDBY" != a.power && undefined != a.volume_db && null !== a.volume_db) {
            ops.push(C.volume.toLowerCase() + "\u00a0" + fmtGain(a.volume_db) + " (" + (a.name || C.ampWord) + ")");    // the receiver's own, at the end
        }

        // the package it arrives in (only its form: the content is above)
        var pcm = /^(pcm|wav|aif)$/.test(o.format) && o.rate && o.bits ? fmtKbps(o.rate * o.bits * 2) : null;
        return { hear: hear, ops: ops, gets: fmtTech(o) + (pcm ? " \u00b7 " + pcm : ""), lossy: lossy.length > 0 };
    }

    function renderChain() {
        if (!chainEl) {
            return;
        }
        // built again on every answer (the measured bitrate changes): not when nothing changed, and where it was
        // scrolled to stays (on a phone the window scrolls, and it jumped to the top)
        var content = chainEl.querySelector(".v-dialog__content"), old = content.querySelector(".v-dialog"), shown = JSON.stringify(chainData);
        if (old && shown == chainShown) {
            return;
        }
        chainShown = shown;
        var oldText = old && old.querySelector(".v-card__text"), scrolled = old ? [old.scrollTop || 0, (oldText && oldText.scrollTop) || 0] : null;
        var c = chainData, C = T.chain;
        var dlg = node("div", "v-dialog v-dialog--active v-dialog--scrollable wf-chain-dialog");
        dlg.style.width = "640px";
        var card = node("div", "v-card v-sheet " + chainTheme);
        var text = node("div", "v-card__text");
        var button = function (label, onClick, title) {
            var b = node("button", "v-btn v-btn--flat " + chainTheme);
            b.type = "button";
            if (title) {
                b.title = title;
            }
            b.appendChild(node("div", "v-btn__content", label));
            b.addEventListener("click", function (e) {
                e.stopPropagation();
                onClick();
            });
            return b;
        };
        // the player and the status, as the first item
        var head = node("div", "item-info-header wf-chain-head", C.title);
        text.appendChild(head);
        var lv = c ? chainLevel() : "ok";
        var act = c ? activeWarnings() : [], n = act.filter(function (w) { return "info" != w.level; }).length, notes = act.length - n;
        var first = node("p", "item-info-text wf-chain-first");
        first.appendChild(node("span", "", c && c.player ? c.player.name : ""));
        var chip = node("span", "wf-chain-chip wf-st-" + (c ? lv : "info"));
        chip.appendChild(node("span", "mfi wf-chip-icon", ICONS[c ? lv : "info"]));
        chip.appendChild(node("span", "wf-chip-long", !c ? C.asking : n ? n + " " + (1 == n ? C.warning : C.warnings)
            : notes ? notes + " " + (1 == notes ? C.note : C.notes) : C.ok));
        chip.appendChild(node("span", "wf-chip-short", !c ? "\u2026" : n ? "" + n : notes ? "" + notes : ""));    // ok: the icon says it
        first.appendChild(chip);
        text.appendChild(first);
        text.appendChild(node("hr", "v-divider " + chainTheme + " wf-chain-divider"));
        // the steps: a header in the theme's color and the details, as "Bron" and "Getranscodeerd" in Material's box
        if (c) {
            chainBlocks(c).forEach(function (bk) {
                var step = node("div", "wf-step wf-st-" + bk.level + (bk.out ? " wf-ops" : "") + (bk.lossy ? " wf-q-lossy" : "") + (bk.heard ? " wf-last" + (bk.heard.lossy ? " wf-hear-lossy" : "") : ""));
                step.appendChild(node("div", "wf-step-icon"));
                var main = node("div", "wf-step-main");
                var h = node("div", "item-info-header wf-step-head", bk.title);
                if ("ok" != bk.level) {
                    h.appendChild(node("span", "mfi wf-step-status", ICONS[bk.level]));
                }
                if (bk.tag) {
                    h.appendChild(node("span", "wf-alert-tag wf-tag-lossy", bk.tag));
                }
                main.appendChild(h);
                var props = (bk.props || []).filter(function (x) { return x; });
                if (props.length) {
                    main.appendChild(chainText("p", "item-info-text wf-dim", props.map(capital).join(" \u00b7 ")));
                }
                var lines = bk.lines.filter(function (x) { return undefined !== x && null !== x && "" !== x; });
                if (lines.length) {
                    main.appendChild(chainText("p", "item-info-text" + (bk.set ? " wf-set" : "") + (bk.dim ? " wf-dim" : "") + (bk.linkFrom ? " wf-link-from" : "") + ("lines" == bk.linkTo ? " wf-link-to" : ""), lines.map(capital).join(" \u00b7 ")));
                }
                if (bk.plain) {
                    main.appendChild(chainText("p", "item-info-text wf-plain", bk.plain.map(capital).join(" \u00b7 ")));
                }
                if (bk.out) {
                    main.appendChild(node("div", "item-info-header wf-out-head", C.output));
                    main.appendChild(chainText("p", "item-info-text" + ("out" == bk.linkTo ? " wf-link-to" : ""), bk.out.filter(function (x) { return x; }).map(capital).join(" \u00b7 ")));
                }
                if (bk.heard) {
                    // first the package the device gets, then (the last line) what you hear
                    [[ICONS.gets, C.gets.replace("{name}", "player" == bk.key && bk.lines[0] ? bk.lines[0] : bk.title), bk.heard.gets], [ICONS.heard, C.heard, bk.heard.hear]].forEach(function (r) {
                        var hd = node("p", "wf-heard" + (r[0] == ICONS.heard ? " wf-hear" : bk.linkGets ? " wf-link-to" : ""));
                        hd.appendChild(node("span", "mfi wf-heard-icon", r[0]));
                        var tx = chainText("span", "", r[1] + ": " + r[2]);
                        if (r[0] == ICONS.heard && bk.heard.ops.length) {
                            tx = node("div", "");
                            tx.appendChild(chainText("div", "", r[1] + ": " + r[2]));
                            tx.appendChild(chainText("div", "wf-hear-ops", bk.heard.ops.join(" \u00b7 ")));
                        }
                        hd.appendChild(tx);
                        main.appendChild(hd);
                    });
                }
                step.appendChild(main);
                text.appendChild(step);
                var where = main;
                bk.warnings.forEach(function (w) {
                    var t = warnText(w), al = node("div", "wf-alert wf-st-" + w.level + (w.ignored ? " wf-alert-ignored" : ""));
                    al.appendChild(node("span", "mfi wf-alert-icon", ICONS[w.level]));
                    var tx = node("div", "wf-alert-text");
                    var line = node("div", "", t.text);
                    if (w.ignored) {
                        line.appendChild(node("span", "wf-alert-tag", C.ignored));
                    }
                    tx.appendChild(line);
                    if (t.fix) {
                        tx.appendChild(node("div", "wf-alert-fix", t.fix));
                    }
                    al.appendChild(tx);
                    al.appendChild(button(w.ignored ? C.unignore : C.ignore, function () { ignoreWarning(w.code, !w.ignored); }, w.ignored ? null : C.ignoreTip));
                    where.appendChild(al);
                });
            });
        }
        card.appendChild(text);
        // a line from Lyrion's settings to the step that applies them, with a dot at both ends (drawn when laid out)
        text.style.position = "relative";
        var drawLinks = function () {
            // the line of the last step ends at "you hear", with a dot
            var last = text.querySelector(".wf-last"), hr = last && last.querySelector(".wf-hear .wf-heard-icon");
            if (hr) {    // (at its first line: the headphones)
                last.style.setProperty("--wf-tail", Math.max(0, hr.offsetTop + hr.offsetHeight / 2 - 21) + "px");
            }
            var a = text.querySelector(".wf-link-from"), zs = text.querySelectorAll(".wf-link-to"), z = zs[zs.length - 1];
            if (!a || !z) {
                return;
            }
            var tr = text.getBoundingClientRect(), ar = a.getBoundingClientRect(), zr = z.getBoundingClientRect();
            var top = ar.top - tr.top + text.scrollTop + 10, bottom = zr.top - tr.top + text.scrollTop + 10;
            var ln = node("div", "wf-link");
            ln.style.left = (ar.left - tr.left - 10) + "px";
            ln.style.top = top + "px";
            ln.style.height = Math.max(0, bottom - top) + "px";
            text.appendChild(ln);
            // a step on the way that applies one of the settings: a dot there too
            Array.prototype.slice.call(zs, 0, -1).forEach(function (m) {
                var dt = node("div", "wf-link-mid");
                dt.style.left = (ar.left - tr.left - 12) + "px";
                dt.style.top = (m.getBoundingClientRect().top - tr.top + text.scrollTop + 7) + "px";
                text.appendChild(dt);
            });
        };
        var actions = node("div", "v-card__actions");
        actions.appendChild(node("div", "spacer"));
        actions.appendChild(button(C.close, closeChain));
        card.appendChild(actions);
        dlg.appendChild(card);
        // the same on screen (only something that is not shown changed, as the seconds of the bitrate measured): the old one
        // stays, so nothing flickers and the pulses go on
        var sig = card.innerHTML;
        if (old && sig == chainSig) {
            return;
        }
        chainSig = sig;
        while (content.firstChild) {
            content.removeChild(content.firstChild);
        }
        content.appendChild(dlg);
        if (scrolled) {
            dlg.scrollTop = scrolled[0];
            text.scrollTop = scrolled[1];
        }
        drawLinks();    // when laid out, at once (not a moment later: then it flashed)
    }

    // the level in dB under the mouse or finger (also over Material's own bar)
    function hideTip() {
        if (tipEl) {
            tipEl.style.display = "none";
        }
        if (document.body.classList.contains("wf-tip-on")) {
            document.body.classList.toggle("wf-tip-on", false);
        }
    }

    // as Material shows it (its formatSeconds), else m:ss / h:mm:ss
    function fmtTime(secs) {
        if ("function" == globalType("formatSeconds")) {
            return "" + formatSeconds(secs);
        }
        var h = Math.floor(secs / 3600), m = Math.floor(secs / 60) % 60, s = secs % 60;
        return (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (s < 10 ? "0" : "") + s;
    }

    function showTip(bar, clientX) {
        var w = curWave;
        if (!opts.hoverdb || !w || "ok" != w.state) {
            hideTip();
            return;
        }
        var r = bar.getBoundingClientRect();
        var f = r.width ? (clientX - r.left) / r.width : -1;
        if (f < 0 || f > 1) {
            hideTip();
            return;
        }
        var i = Math.min(w.rms.length - 1, Math.floor(f * w.rms.length));
        if (!tipEl) {
            tipEl = document.createElement("div");
            tipEl.className = "wf-tip";
            // it hangs on the body, outside Material's app: take the app's own font
            var app = document.querySelector("[data-app]") || document.querySelector(".application") || document.querySelector(".v-application");
            var font = app && window.getComputedStyle ? window.getComputedStyle(app).fontFamily : "";
            if (font) {
                tipEl.style.fontFamily = font;
            }
            document.body.appendChild(tipEl);
        }
        var dur = curDuration > 1 ? fmtTime(Math.floor(curDuration * f)) : "";
        var m = marks(w, curDuration), mark = "";
        if (opts.loudest && m.loudest >= 0 && Math.abs(i - m.loudest) <= m.half) {
            mark = T.loudest;
        } else if (opts.silence && m.silence.some(function (r) { return i >= r[0] && i <= r[1]; })) {
            mark = T.silence;
        }
        var num = function (v) { return fmtDb(v, 1).replace(" dB", ""); };
        var cr = (w.crest || crestSeries(w))[i];
        var stereo = w.stereo && "stereo" == shape();
        // a small table instead of one long line, in the look of Material's own tooltip: it fits a phone held
        // upright, the numbers (in the code font) under each other
        while (tipEl.firstChild) {
            tipEl.removeChild(tipEl.firstChild);
        }
        var head = node("div", "wf-tip-head");
        head.appendChild(node("span", "", dur));
        if (mark) {
            head.appendChild(node("span", "wf-tip-mark", mark));
        }
        tipEl.appendChild(head);
        var table = node("div", "wf-tip-grid" + (stereo ? " wf-tip-lr" : ""));
        var cell = function (text, cls) { table.appendChild(node("span", cls || "", text)); };
        var dyn = null != cr ? fmtDbNum(cr, 1).replace(/^\u2212/, "").replace(" dBFS", "") : null;
        if (stereo) {
            var c = (w.corr[i] - 500) / 500;
            cell("");
            cell("L", "wf-tip-ch");
            cell("R", "wf-tip-ch");
            cell("");
            cell(T.avg, "wf-tip-lbl"); cell(num(w.rmsL[i]), "wf-tip-n"); cell(num(w.rmsR[i]), "wf-tip-n"); cell("dB", "wf-tip-u");
            cell(T.peak, "wf-tip-lbl"); cell(num(w.peakL[i]), "wf-tip-n"); cell(num(w.peakR[i]), "wf-tip-n"); cell("dB", "wf-tip-u");
            cell(T.corr, "wf-tip-lbl"); cell((c < 0 ? "\u2212" : "") + (T.comma ? Math.abs(c).toFixed(2).replace(".", ",") : Math.abs(c).toFixed(2)), "wf-tip-n wf-tip-span"); cell("");
            if (null !== dyn) {
                cell(T.dyn, "wf-tip-lbl"); cell(dyn, "wf-tip-n wf-tip-span"); cell("dB", "wf-tip-u");
            }
        } else {
            cell(T.avg, "wf-tip-lbl"); cell(num(w.rms[i]), "wf-tip-n"); cell("dB", "wf-tip-u");
            cell(T.peak, "wf-tip-lbl"); cell(num(w.peak[i]), "wf-tip-n"); cell("dB", "wf-tip-u");
            if (null !== dyn) {
                cell(T.dyn, "wf-tip-lbl"); cell(dyn, "wf-tip-n"); cell("dB", "wf-tip-u");
            }
        }
        tipEl.appendChild(table);
        // above the wave, over the finger or the mouse, but never past the edge of the screen
        tipEl.style.display = "block";
        var tw = tipEl.offsetWidth || 200, th = tipEl.offsetHeight || 70;
        tipEl.style.left = Math.max(8, Math.min(window.innerWidth - tw - 8, clientX - tw / 2)) + "px";
        tipEl.style.top = (r.top - th - 8 >= 8 ? r.top - th - 8 : r.bottom + 8) + "px";

        if (!document.body.classList.contains("wf-tip-on")) {
            document.body.classList.toggle("wf-tip-on", true);
        }
    }

    function pointer(ev) {
        var p = ev.touches && ev.touches.length ? ev.touches[0] : ev;
        var el = ev.target && ev.target.closest ? ev.target.closest(".pbar") : null;
        clearTimeout(tipTimer);
        if (el && !el.closest(".np-bar")) {
            showTip(el, p.clientX);
        } else {
            hideTip();
        }
    }

    // room between the track details (last line: rating stars or album) and the format line, portrait only
    var lift = 20;
    function setLift() {
        var l = compact() ? 0 : 20;
        var tech = document.querySelector(".np-controls .np-tech");
        var info = document.querySelector(".np-portrait-track-info");
        var last = info && info.querySelector("#np-track-info") && info.querySelector("#np-track-info").lastElementChild;
        if (l && tech && last && info.getBoundingClientRect().height > 0) {    // (offsetParent is null in a fixed container)
            var bottom = Math.min(last.getBoundingClientRect().bottom, info.getBoundingClientRect().bottom);
            var room = tech.getBoundingClientRect().top + lift - bottom - 4;    // (the GAP_PX shift of tech and wave cancels out)
            l = Math.max(0, Math.min(20, Math.floor(room)));
        }
        if (l != lift) {
            lift = l;
            document.body.style.setProperty("--wf-lift", l + "px");
        }
    }

    function tick() {
        try {
            if (!np || np._isDestroyed) {
                np = findNp(app);
            }
            askPref();
            setLanguage();
            var ps = np && np.playerStatus;
            var cur = ps && ps.current;
            var url = cur && cur.url;
            // local files, and streams whose waveform the VU meter service recorded (anything else: "none")
            var w = url ? load(url) : null;
            curWave = w && "ok" == w.state ? w : null;
            curDuration = cur ? +cur.duration || 0 : 0;
            var on = !!curWave && "bar" != shape();
            var pct = cur ? +cur.pospc || 0 : 0;
            var bars = document.querySelectorAll(".pbar");
            var any = false;
            for (var i = 0; i < bars.length; ++i) {
                var bar = bars[i];
                var here = on && !bar.closest(".np-bar");
                any = any || here;
                if (bar.classList.contains("wf-on") != here) {
                    bar.classList.toggle("wf-on", here);
                }
                if (here) {
                    draw(bar, w, pct, !!ps.isplaying);
                }
            }
            showDr(w);
            showLevel(curWave, pct);
            askChain(cur);
            showChainDot();
            arrange();
            showDrBadges();
            if (!curWave) {
                hideTip();
            }
            if (document.body.classList.contains("wf-np") != any) {
                document.body.classList.toggle("wf-np", any);
            }
            if (any) {
                setLift();
            }
        } catch (e) {
            console.warn("Waveform:", e);
        }
    }

    function install() {
        if (window.waveformMaterialInstalled) {
            return;
        }
        window.waveformMaterialInstalled = true;
        addStyle();
        document.addEventListener("keydown", function (e) {
            if ("Escape" == e.key) {
                closeChain();
                closeMenu();
            }
        });
        document.addEventListener("mousemove", pointer, { passive: true });
        document.addEventListener("touchstart", pointer, { passive: true });
        document.addEventListener("touchmove", pointer, { passive: true });
        document.addEventListener("touchend", function () {
            clearTimeout(tipTimer);
            tipTimer = setTimeout(hideTip, 1500);
        }, { passive: true });
        setInterval(tick, TICK_MS);
        tick();
    }

    function waitForMaterial(attempt) {
        var missing = missingGlobals();
        if (0 == missing.length) {
            install();
        } else if (attempt < WAIT_LIMIT) {
            setTimeout(function () { waitForMaterial(attempt + 1); }, WAIT_MS);
        } else {
            console.warn("Waveform: Material Skin changed, the waveform is disabled. Missing: " + missing.join(", "));
        }
    }

    waitForMaterial(0);
})();
