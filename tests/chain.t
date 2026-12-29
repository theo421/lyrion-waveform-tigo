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

done_testing;
