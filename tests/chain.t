use strict;
use warnings;
use Test::More;

use_ok('Plugins::Waveform::Chain');
my $C = 'Plugins::Waveform::Chain';
my $codes = sub { join ' ', map { "$_->{level}:$_->{code}" } @{ $C->can('assess')->($_[0]) } };

# SqueezeDSP's settings file (the original's defaults, then a player with the Room EQ correction)
my $d = $C->can('dsp')->('{"Client":{"Bypass":1,"Preamp":0,"Balance":0,"Width":0,"Delay":{"delay":0},"Loudness":{"enabled":0,"listening_level":85},'
	. '"Filters":[],"FIRWavFile":"-","FIRStrength":100,"Crossfeed":"off","ReplayGain":{"enabled":0,"mode":3,"fixed_gain":-6.0,"spotify_gain":-4.0}},"ClientName":"","Revision":0}');
is $d->{on}, 0, 'dsp: Bypass 1 = off';
is $d->{fir}, undef, 'dsp: FIR "-" = none';
$d = $C->can('dsp')->('{"Client":{"Bypass":"0","Preamp":-2,"Balance":3,"FIRWavFile":"/p/SqueezeDSP/Impulses/RoomEQ_aa_aa_cd_24_65_26_1797973767.wav",'
	. '"FIRStrength":100,"Filters":[{"FilterType":"peak","Frequency":100,"Gain":-3,"Slope":1.41,"SlopeType":"Q"},{"FilterType":"peak","Frequency":1000,"Gain":0}],'
	. '"Loudness":{"enabled":1},"Crossfeed":"light","ReplayGain":{"enabled":"1","mode":"2"}}}');
is_deeply [ @$d{qw(on preamp balance fir roomeq peq loudness crossfeed rg rg_mode)} ],
	[ 1, -2, 3, 'RoomEQ_aa_aa_cd_24_65_26_1797973767.wav', 1, 1, 1, 'light', 1, 2 ], 'dsp: Bypass "0" = on, Room EQ, one PEQ band that does something';
is $C->can('dsp')->('not json'), undef, 'dsp: a broken file';

# the bridges: the device by its MAC, over the <common> values; no secrets
my $xml = '<squeeze2raop><common><sample_rate>96000</sample_rate><volume_mode>2</volume_mode><alac_encode>0</alac_encode></common>'
	. '<device><udn>x</udn><name>Keuken</name><mac>aa:aa:00:00:00:01</mac></device>'
	. '<device><udn>y</udn><name>DENON-AVR-3312</name><friendly_name>Denon AVR-3312</friendly_name><mac>AA:AA:CD:24:65:26</mac>'
	. '<alac_encode>1</alac_encode><credentials>secret</credentials></device></squeeze2raop>';
my $b = $C->can('bridge')->($xml, 'aa:aa:cd:24:65:26');
is_deeply [ @$b{qw(name friendly_name sample_rate volume_mode alac_encode)} ], [ 'DENON-AVR-3312', 'Denon AVR-3312', 96000, 2, 1 ],
	'bridge: the device (MAC in any case) over common';
ok !exists $b->{credentials}, 'bridge: credentials left out';
is $C->can('bridge')->($xml, 'bb:bb:00:00:00:09'), undef, 'bridge: another MAC';
is $C->can('bridge')->('<squeeze2upnp><device><name>A &amp; B</name><mac>bb:bb:1</mac></device></squeeze2upnp>', 'bb:bb:1')->{name}, 'A & B', 'bridge: entities';

# the warnings
my %flac = (format => 'flc', rate => 44100, bits => 16);
is $codes->({ file => {%flac}, stream => {%flac}, lms => { rg_mode => 1 }, route => 'native' }), '', 'native, LMS ReplayGain: nothing';
is $codes->({ file => {%flac}, stream => {%flac}, lms => { rg_mode => 0 }, route => 'native' }), 'info:rg_off', 'no ReplayGain at all: a note';
is $codes->({ file => {%flac}, stream => { %flac, bits => 24 }, lms => { rg_mode => 3 }, route => 'squeezedsp', dsp => { on => 1, rg => 1 } }),
	'error:rg_double', 'ReplayGain in LMS and SqueezeDSP: twice';
is $codes->({ file => {%flac}, stream => {%flac}, lms => { rg_mode => 0 }, route => 'squeezedsp', dsp => { on => 1, rg => 1, balance => -2 } }),
	'warn:balance', 'SqueezeDSP ReplayGain only (fine), a balance';
is $codes->({ file => {%flac}, stream => {%flac}, lms => { rg_mode => 1 }, route => 'squeezedsp', dsp => { on => 0 } }),
	'warn:dsp_bypass', 'through SqueezeDSP with the DSP off';
is $codes->({ file => { format => 'flc', rate => 96000, bits => 24 }, stream => { format => 'mp3', rate => 48000, bits => 16 }, lms => { rg_mode => 1 } }),
	'error:lossy warn:rate_down warn:bits_down', 'lossless to mp3, lower rate and bits';
is $codes->({ file => { format => 'flc', rate => 96000, bits => 24 }, stream => { format => 'flc', rate => 48000, bits => 24 }, lms => { rg_mode => 1 },
	player => { max_rate => 48000 } }), 'warn:rate_down info:max_rate', 'a player that can do 48 kHz';
is $codes->({ file => {%flac}, stream => { %flac, bits => 24 }, lms => { rg_mode => 1 }, bridge => { type => 'airplay' } }),
	'warn:airplay', 'AirPlay: 24 bit goes to 16';
is $codes->({ file => {%flac}, stream => {%flac}, lms => { rg_mode => 1 }, bridge => { type => 'airplay' } }), '', 'AirPlay with 16/44.1: nothing';
is $codes->({ file => {%flac}, stream => {%flac}, lms => { rg_mode => 1 }, bridge => { type => 'upnp', mode => 'thru' } }),
	'warn:upnp_thru_rg', 'UPnP thru: the bridge does not apply ReplayGain (gapless by the next track: fine)';
is $codes->({ file => {%flac}, stream => {%flac}, lms => { rg_mode => 1 }, bridge => { type => 'upnp', mode => 'flc:0,flow' } }), '', 'UPnP flac with flow: nothing';

# the amplifier: in Pure Direct nothing of its processing counts
my %dsp = (route => 'squeezedsp', dsp => { on => 1, rg => 1, fir => 'RoomEQ_x.wav', loudness => 1 });
is $codes->({ file => {%flac}, stream => {%flac}, lms => {}, %dsp, amp => { ok => 1, power => 'ON', mode => 'PURE DIRECT', multeq => 'AUDYSSEY', dyneq => 'ON', dynvol => 'NGT' } }),
	'', 'Pure Direct: Audyssey, Dynamic EQ and Volume do not count';
is $codes->({ file => {%flac}, stream => {%flac}, lms => {}, %dsp, amp => { ok => 1, power => 'ON', mode => 'STEREO', multeq => 'AUDYSSEY', dyneq => 'ON', dynvol => 'NGT' } }),
	'error:amp_double_eq warn:amp_mode warn:amp_dynvol warn:amp_double_loudness', 'Stereo with Audyssey on top of Room EQ, Dynamic Volume, two loudness';
is $codes->({ file => {%flac}, stream => {%flac}, lms => { rg_mode => 1 }, amp => { error => 'no connection' } }), 'info:amp_unreachable', 'the receiver does not answer';
is $codes->({ file => {%flac}, stream => {%flac}, lms => { rg_mode => 1 }, amp => { ok => 1, power => 'STANDBY' } }), 'info:amp_standby', 'the receiver is in standby';

# ignored kinds of warnings: marked and put last
my $m = $C->can('mark_ignored')->([ { level => 'error', code => 'rg_double' }, { level => 'warn', code => 'balance' }, { level => 'warn', code => 'airplay' } ], ['rg_double']);
is join(' ', map { $_->{code} . ($_->{ignored} ? '(ignored)' : '') } @$m), 'balance airplay rg_double(ignored)', 'ignored: marked and last';
is join(' ', map { $_->{ignored} } @{ $C->can('mark_ignored')->([ { code => 'x' } ], undef) }), '0', 'nothing ignored';

is $codes->({ file => {%flac}, stream => {%flac}, lms => { rg_mode => 1 }, bridge => { type => 'upnp', mode => 'auto', accept_nexturi => '0' } }),
	'warn:upnp_gapped', 'UPnP with gapless off: a pause between tracks';
# SqueezeDSP's real output: 24 bit (Lyrion says 16), so AirPlay truncates it
is $codes->({ file => {%flac}, stream => { %flac, bits_dsp => 24 }, lms => { rg_mode => 0 }, route => 'squeezedsp', dsp => { on => 1, rg => 1 },
	bridge => { type => 'airplay' } }), 'warn:airplay', 'AirPlay with SqueezeDSP 24 bit (bits from its rule)';

# SqueezeDSP set up for the player, but this track goes past it (alcx: Lyrion's alcx -> pcm comes before SqueezeDSP's alcx -> flc)
is $codes->({ file => { format => 'alcx', rate => 44100, bits => 16 }, stream => { format => 'pcm', rate => 44100, bits => 16 }, lms => { rg_mode => 0 },
	route => 'faad', dsp => { on => 1, rg => 1, rules => 1 } }), 'warn:dsp_skipped', 'alcx past SqueezeDSP: said so, not "ReplayGain off"';
is $codes->({ file => { format => 'alcx' }, stream => { format => 'pcm' }, lms => { rg_mode => 0 }, route => 'faad', dsp => { on => 1, rg => 0, rules => 1 } }),
	'warn:dsp_skipped info:rg_off', 'past SqueezeDSP with its ReplayGain off: both';
is $codes->({ file => {%flac}, stream => {%flac}, lms => { rg_mode => 1 }, route => 'native', dsp => { on => 1, rg => 1, rules => 0 } }),
	'', 'SqueezeDSP settings but no rules for the player (not used, or off): nothing';
is $codes->({ file => {%flac}, stream => { %flac, bits_dsp => 24 }, lms => { rg_mode => 0 }, route => 'squeezedsp', dsp => { on => 1, rg => 1, rules => 1 } }),
	'', 'FLAC through SqueezeDSP: nothing';
my ($sk) = grep { $_->{code} eq 'dsp_skipped' } @{ $C->can('assess')->({ file => { format => 'wav' }, stream => { format => 'pcm' }, lms => {}, route => 'native', dsp => { on => 1, rules => 1 } }) };
is_deeply [ @{ $sk->{args} }{qw(from to)} ], [ 'wav', 'pcm' ], 'dsp_skipped: from and to';

# a sync group: a player that plays along says so (what is shown is the master's); the master and a single player do not
my $sy = sub { join ' ', map { $_->{code} } grep { $_->{code} =~ /^sync/ } @{ $C->can('assess')->({ lms => {}, @_ }) } };
is $sy->(sync => { master => 'DENON-3312 [UPnP]', is_master => 0 }), 'sync_slave', 'sync: a player that plays along';
my ($sw) = grep { $_->{code} eq 'sync_slave' } @{ $C->can('assess')->({ lms => {}, sync => { master => 'DENON-3312 [UPnP]', is_master => 0 } }) };
is $sw->{args}{master}, 'DENON-3312 [UPnP]', 'sync: the master named';
is $sy->(sync => { master => 'DENON-3312 [UPnP]', is_master => 1, others => 'Werkkamer' }), '', 'sync: the master, nothing';
is $sy->(), '', 'sync: not synced, nothing';

# Lyrion's default instead of ReplayGain data (as Slim::Player::ReplayGain::fetchGainMode)
{
	package T::Track; sub new { my ($c, %a) = @_; bless {%a}, $c } sub replay_gain { $_[0]{rg} } sub remote { $_[0]{remote} } sub url { 'x' } sub album { $_[0]{album} }
	package T::Song; sub new { bless { t => $_[1] }, $_[0] } sub currentTrack { $_[0]{t} } sub currentTrackHandler { undef }
	package Slim::Player::ReplayGain; sub trackAlbumMatch { $main::MATCH }
}
our $MATCH = 0;
my $rgd = sub { my ($mode, %t) = @_; $C->can('_rgDefault')->(undef, T::Song->new(T::Track->new(%t)), $mode) };
is $rgd->(3, remote => 1), 'remote', 'rg default: a stream without gain';
is $rgd->(3, remote => 1, rg => -7.1), undef, 'rg default: a stream with its own gain';
is $rgd->(0, remote => 1), undef, 'rg default: ReplayGain off';
is $rgd->(1), 'local', 'rg default: track mode, no track gain';
is $rgd->(2), undef, 'rg default: album mode never uses it';
is $rgd->(3, album => T::Track->new(rg => -6)), 'local', 'rg default: smart, album gain but no album around it, no track gain';
$MATCH = 1;
is $rgd->(3, album => T::Track->new(rg => -6)), undef, 'rg default: smart, album gain used';

# SqueezeDSP's ReplayGain, as its engine chooses it (foxLyrionDSP ResolveReplayGain)
my $dg = sub { join ' ', $C->can('dspGain')->(@_) };
my %d3 = (rg_mode => 3, rg_fixed => -6, rg_spotify => -4);
is $dg->({ %d3 }, { track_gain => -7.2, album_gain => -6.2 }, { album_gain => -6.2 }, {}, 0), '-6.2 album', 'dsp rg: smart, the previous track of the album';
is $dg->({ %d3 }, { track_gain => -7.2, album_gain => -6.2 }, {}, { album_gain => -6.2 }, 0), '-6.2 album', 'dsp rg: smart, the next track of the album';
is $dg->({ %d3 }, { track_gain => -7.2, album_gain => -6.2 }, { album_gain => -3 }, {}, 1), '-7.2 track', 'dsp rg: smart, no album around it';
is $dg->({ %d3 }, {}, {}, {}, 0), '-6 fixed', 'dsp rg: no data, its fixed gain';
is $dg->({ %d3 }, { album_id => 'qobuz:album:1' }, {}, { album_id => 'qobuz:album:1' }, 0), '-6 fixed', 'dsp rg: an album by its id without gain, fixed';
is $dg->({ %d3 }, { url => 'spotify://track:x', track_gain => -9 }, {}, {}, 0), '-4 spotify', 'dsp rg: Spotify, its own gain';
is $dg->({ %d3, rg_mode => 1 }, { track_gain => -7.2, album_gain => -6.2 }, { album_gain => -6.2 }, {}, 1), '-7.2 track', 'dsp rg: track mode';
is $dg->({ %d3, rg_mode => 2 }, { track_gain => -7.2, album_gain => -6.2 }, {}, {}, 1), '-6.2 album', 'dsp rg: album mode, in album order';
is $dg->({ %d3, rg_mode => 2 }, { track_gain => -7.2, album_gain => -6.2 }, {}, {}, 0), '-7.2 track', 'dsp rg: album mode, not in album order';
is $dg->({ rg_mode => 0 }, {}, {}, {}, 0), '-6 fixed', 'dsp rg: mode 0 is smart, fixed gain -6 when not set';

# the engine's file: Go's gob of PreviousTrackCache { TrackURL string; TrackGain float64 } (the type, then the value)
my $guint = sub { my $u = shift; return chr $u if $u < 128; my $b = pack 'Q>', $u; $b =~ s/^\0+//; chr(256 - length $b) . $b };
my $gob = sub {
	my ($url, $gain) = @_;
	my $type = $guint->(129) . "\x01\x01\x12PreviousTrackCache\x01\x02\x01\x08TrackURL\x01\x0c\x00\x01\tTrackGain\x01\x08\x00\x00\x00";    # -65: a wireType (passed over)
	my $val = $guint->(130) . ($url ne '' ? "\x01" . $guint->(length $url) . $url : '')
		. ($gain ? ($url ne '' ? "\x01" : "\x02") . $guint->(unpack 'Q<', pack 'd>', $gain) : '') . "\x00";
	return $guint->(length $type) . $type . $guint->(length $val) . $val;
};
is join(' ', $C->can('prevTrack')->($gob->('file:///music/a.flac', -6.2))), 'file:///music/a.flac -6.2', 'engine file: the URL and the gain';
is join(' ', $C->can('prevTrack')->($gob->('file:///music/b.flac', 0))), 'file:///music/b.flac 0', 'engine file: 0 dB is left out by gob, read as 0';
is join(' ', $C->can('prevTrack')->($gob->('x' x 300, 3.5))), ('x' x 300) . ' 3.5', 'engine file: a long URL (its length in two bytes)';
is scalar(() = $C->can('prevTrack')->("\x05\xff")), 0, 'engine file: broken, nothing';
# the file of the engine on hal (29 Dec 2026, SqueezeDSP 0.1.72, the Denon), as od printed it
my $hal = pack 'H*', join '', split ' ', q{
3a 7f 03 01 01 12 50 72 65 76 69 6f 75 73 54 72 61 63 6b 43 61 63 68 65 01 ff 80 00 01 02 01 08
 54 72 61 63 6b 55 52 4c 01 0c 00 01 09 54 72 61 63 6b 47 61 69 6e 01 08 00 00 00 ff c9 ff 80 01
 ff b9 66 69 6c 65 3a 2f 2f 2f 6d 75 73 69 63 2f 76 61 72 69 6f 75 73 25 32 30 61 72 74 69 73 74
 73 2f 62 65 62 6f 70 25 32 30 73 74 6f 72 79 25 32 30 28 74 68 65 25 32 30 65 6e 63 79 63 6c 6f
 70 65 64 69 61 25 32 30 6f 66 25 32 30 6a 61 7a 7a 25 32 30 2d 25 32 30 70 61 72 74 25 32 30 34
 29 25 32 30 2d 25 32 30 64 65 78 74 65 72 25 32 30 67 6f 72 64 6f 6e 2c 25 32 30 76 6f 6c 2e 25
 32 30 33 25 32 30 28 31 39 35 32 25 65 32 25 38 30 25 39 33 35 33 29 2f 34 32 30 36 25 32 30 2d
 25 32 30 63 72 79 25 32 30 6d 65 25 32 30 61 25 32 30 72 69 76 65 72 2e 6d 70 33 01 f8 ae 47 e1
 7a 14 ae 12 c0 00};
my ($hu, $hg) = $C->can('prevTrack')->($hal);
like $hu, qr{^file:///music/various%20artists/.*river\.mp3\z}, 'engine file on hal: the URL';
is sprintf('%.2f', $hg), '-4.67', 'engine file on hal: the gain';
# what the engine applied, kept per player; its URL is in small letters, Lyrion's is not (hal, 29 Dec 2026)
$C->can('_engineKeep')->('bb:bb:cd:24:65:26', 'file:///music/the%20chet%20baker%20quintet/106%20-%20chabootie.flac', -7.4);
$C->can('_engineKeep')->('bb:bb:cd:24:65:26', 'file:///music/the%20chet%20baker%20quintet/107%20-%20carpisie%27s%20groove.flac', -6.9);
is $C->can('engineGain')->('BB:BB:CD:24:65:26', 'file:///music/The%20Chet%20Baker%20Quintet/106%20-%20Chabootie.flac'), -7.4, 'engine gain: the playing track, while the engine is at the next one, in other letters';
is $C->can('engineGain')->('bb:bb:cd:24:65:26', 'file:///music/other.flac'), undef, 'engine gain: a track it did not do';
is $C->can('gainFrom')->(-6.2, -6.2, 'album', {}, {}), 'album', 'applied gain: as worked out';
is $C->can('gainFrom')->(-7.2, -6.2, 'album', { track_gain => -7.2, album_gain => -6.2 }, {}), 'track', 'applied gain: the engine chose the track gain';
is $C->can('gainFrom')->(-6, -7.2, 'track', {}, { rg_fixed => -6 }), 'fixed', 'applied gain: its fixed gain';
is $C->can('gainFrom')->(-1.3, -7.2, 'track', {}, {}), undef, 'applied gain: none of these, not named';

done_testing;
