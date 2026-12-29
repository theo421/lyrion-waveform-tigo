package Plugins::Waveform::Chain;

# The signal chain of a player, for the overview in Material (["waveform","chain"]): what happens to the sound from
# the file to the amplifier, and the warnings when something does not fit together. Read-only: it reads what LMS,
# SqueezeDSP (its settings file per player), the UPnP or AirPlay bridge (their XML) and, when set, a Denon receiver
# (Denon.pm, in a helper process) know; it changes nothing.
#
#   file     format, bits, rate, DR                    lms     ReplayGain mode and the gain LMS applies, volume
#   dsp      SqueezeDSP's settings (on/off, ...)       route   how LMS streams it: native, squeezedsp, or the program
#   stream   what LMS sends: format, bits, rate        player  the device and what it can do
#   bridge   upnp or airplay, from its config file     amp     the receiver's status (power, volume, mode, Audyssey)
#
# The parse and assess functions are plain Perl (tests); gather() needs LMS.

use strict;
use warnings;

use File::Basename ();
use File::Spec ();
use JSON::PP ();

my %LOSSLESS = map { $_ => 1 } qw(flc alc alcx wav aif pcm ape wvp dsf dff);
my %LOSSY    = map { $_ => 1 } qw(mp3 aac mp4 mp4x ogg ops wma);

sub _num { my $v = shift; return defined $v && !ref $v && $v =~ /^\s*[-+]?(?:\d+\.?\d*|\.\d+)\s*$/ ? $v + 0 : undef }
sub _on  { my $v = shift; return defined $v && !ref $v && ("$v" eq '1' || lc "$v" eq 'true') ? 1 : 0 }

# dsp($json_text) -> the settings of SqueezeDSP for one player that matter for the sound, or undef
sub dsp {
	my ($text) = @_;
	my $j = eval { JSON::PP->new->relaxed->decode($text // '') };
	return undef unless ref $j eq 'HASH' && ref $j->{Client} eq 'HASH';
	my $c = $j->{Client};
	my $fir = defined $c->{FIRWavFile} && !ref $c->{FIRWavFile} ? $c->{FIRWavFile} : '';
	$fir = '' if $fir eq '-' || lc $fir eq 'none';
	my @peq = grep { ref $_ eq 'HASH' } @{ ref $c->{Filters} eq 'ARRAY' ? $c->{Filters} : [] };
	my $rg = ref $c->{ReplayGain} eq 'HASH' ? $c->{ReplayGain} : {};
	my $lo = ref $c->{Loudness} eq 'HASH' ? $c->{Loudness} : {};
	my $cross = defined $c->{Crossfeed} && !ref $c->{Crossfeed} ? lc $c->{Crossfeed} : 'off';
	return {
		on        => defined $c->{Bypass} && "$c->{Bypass}" eq '0' ? 1 : 0,    # DSP on only when Bypass is exactly 0
		preamp    => _num($c->{Preamp}) // 0,
		balance   => _num($c->{Balance}) // 0,
		width     => _num($c->{Width}) // 0,
		delay     => _num(ref $c->{Delay} eq 'HASH' ? $c->{Delay}{delay} : $c->{Delay}) // 0,
		loudness  => _on($lo->{enabled}),
		loudness_level => _num($lo->{listening_level}),
		fir       => length $fir ? File::Basename::basename($fir) : undef,
		roomeq    => $fir =~ m{(?:^|/)RoomEQ_[^/]*\z} ? 1 : 0,
		fir_strength => _num($c->{FIRStrength}) // 100,
		peq       => scalar(grep { (_num($_->{Gain}) // 0) != 0 } @peq),
		crossfeed => $cross eq 'off' ? undef : $cross,
		rg        => _on($rg->{enabled}),
		rg_mode   => _num($rg->{mode}) // 3,
		rg_fixed  => _num($rg->{fixed_gain}),
		rg_spotify => _num($rg->{spotify_gain}),
		output    => defined $c->{OutputFormat} && !ref $c->{OutputFormat} ? $c->{OutputFormat} : undef,
	};
}

# the simple <name>value</name> elements of a piece of XML
sub _elements {
	my ($xml) = @_;
	my %h;
	while ($xml =~ m{<(\w+)>([^<]*)</\1>}g) {
		my ($k, $v) = ($1, $2);
		$v =~ s/&lt;/</g; $v =~ s/&gt;/>/g; $v =~ s/&quot;/"/g; $v =~ s/&apos;/'/g; $v =~ s/&amp;/&/g;
		$h{$k} = $v;
	}
	return \%h;
}

# bridge($xml, $mac) -> the settings of the device with this MAC from upnpbridge.xml or raopbridge.xml (the
# <common> values, overlaid by the device's own), or undef. Secrets (credentials, password) are left out.
sub bridge {
	my ($xml, $mac) = @_;
	return undef unless defined $xml && defined $mac;
	my ($common) = $xml =~ m{<common>(.*?)</common>}s;
	my %c = %{ _elements($common // '') };
	while ($xml =~ m{<device>(.*?)</device>}gs) {
		my $d = _elements($1);
		next unless lc($d->{mac} // '') eq lc $mac;
		my %r = (%c, %$d);
		delete @r{qw(credentials password)};
		return \%r;
	}
	return undef;
}

sub _w { my ($level, $code, $block, %args) = @_; return { level => $level, code => $code, block => $block, args => \%args } }

# assess($chain) -> [ { level (error | warn | info), code, block, args } ], the most serious first
sub assess {
	my ($c) = @_;
	my @w;
	my ($f, $s, $l, $d, $br, $p, $amp) = map { $c->{$_} || {} } qw(file stream lms dsp bridge player amp);
	my $sbits = $s->{bits_dsp} || $s->{bits};    # what really goes to the player
	my $through = ($c->{route} // '') eq 'squeezedsp';
	my $dspOn = $through && $d->{on};
	# SqueezeDSP is set up for this player (its rules are there, the DSP on), but this track goes past it: LMS takes
	# the first format of the player that has a rule, and SqueezeDSP writes rules to FLAC and MP3 only, so for
	# alcx (pcm comes before flc) or wav (LMS puts pcm first) its own rule comes first
	my $skipped = !$through && $d->{on} && $d->{rules} && defined $f->{format} && !$f->{remote};

	# ReplayGain: twice, or not at all
	if (($l->{rg_mode} // 0) && $dspOn && $d->{rg}) {
		push @w, _w(error => 'rg_double', 'lms');
	}
	elsif (!($l->{rg_mode} // 0) && !($dspOn && $d->{rg}) && !($skipped && $d->{rg}) && defined $f->{format} && !$f->{remote}) {
		push @w, _w(info => 'rg_off', 'lms');
	}
	push @w, _w(warn => 'dsp_skipped', 'stream', from => $f->{format}, to => $s->{format} // '?') if $skipped;
	# SqueezeDSP
	push @w, _w(warn => 'dsp_bypass', 'dsp') if $through && %$d && !$d->{on};
	push @w, _w(warn => 'balance', 'dsp', balance => $d->{balance}) if $dspOn && $d->{balance};
	# what LMS sends
	if ($LOSSLESS{ $f->{format} // '' } && $LOSSY{ $s->{format} // '' }) {
		push @w, _w(error => 'lossy', 'stream', from => $f->{format}, to => $s->{format});
	}
	if (($s->{rate} // 0) && ($f->{rate} // 0) && $s->{rate} < $f->{rate}) {
		push @w, _w(warn => 'rate_down', 'stream', from => $f->{rate}, to => $s->{rate});
	}
	if (($sbits // 0) && ($f->{bits} // 0) && $sbits < $f->{bits}) {
		push @w, _w(warn => 'bits_down', 'stream', from => $f->{bits}, to => $sbits);
	}
	if (($p->{max_rate} // 0) && ($f->{rate} // 0) > $p->{max_rate}) {
		push @w, _w(info => 'max_rate', 'player', rate => $f->{rate}, max => $p->{max_rate});
	}
	# in a sync group: what is shown (rule, SqueezeDSP, ReplayGain) is the master's
	push @w, _w(info => 'sync_slave', 'player', master => $c->{sync}{master}) if $c->{sync} && !$c->{sync}{is_master};
	# the bridge
	if (($br->{type} // '') eq 'airplay') {
		my $bits = $sbits || $f->{bits} || 16;
		my $rate = $s->{rate} || $f->{rate} || 44100;
		push @w, _w(warn => 'airplay', 'bridge', rate => $rate, bits => $bits) if $rate != 44100 || $bits > 16;
	}
	elsif (($br->{type} // '') eq 'upnp') {
		my $mode = lc($br->{mode} // 'auto');
		push @w, _w(warn => 'upnp_thru_rg', 'bridge') if $mode =~ /^thru/ && ($l->{rg_mode} // 0);
		push @w, _w(warn => 'upnp_16', 'bridge') if ($br->{L24_format} // '') eq '2' && (($sbits || $f->{bits} || 16) > 16);
		# gapless: flow mode (one stream), or the next track handed over in advance (accept_nexturi, on by default);
		# a warning only when both are off
		push @w, _w(warn => 'upnp_gapped', 'bridge') if $mode !~ /\bflow\b/ && ($br->{accept_nexturi} // '1') eq '0';
	}
	# the amplifier
	if (%$amp) {
		if ($amp->{error}) {
			push @w, _w(info => 'amp_unreachable', 'amp');
		}
		elsif (($amp->{power} // '') eq 'STANDBY') {
			push @w, _w(info => 'amp_standby', 'amp');
		}
		elsif ($amp->{ok}) {
			my $direct = ($amp->{mode} // '') =~ /^(?:PURE DIRECT|DIRECT)$/;
			if (!$direct) {
				push @w, _w(warn => 'amp_mode', 'amp', mode => $amp->{mode} // '?');
				my $eq = ($amp->{multeq} // 'OFF') ne 'OFF';
				push @w, _w(error => 'amp_double_eq', 'amp') if $eq && $dspOn && $d->{fir};
				push @w, _w(info => 'amp_multeq', 'amp', multeq => $amp->{multeq}) if $eq && !($dspOn && $d->{fir});
				push @w, _w(warn => 'amp_dynvol', 'amp', dynvol => $amp->{dynvol}) if ($amp->{dynvol} // 'OFF') ne 'OFF';
				if (($amp->{dyneq} // 'OFF') eq 'ON') {
					push @w, $dspOn && $d->{loudness} ? _w(warn => 'amp_double_loudness', 'amp') : _w(info => 'amp_dyneq', 'amp');
				}
			}
		}
	}
	my %rank = (error => 0, warn => 1, info => 2);
	return [ sort { $rank{ $a->{level} } <=> $rank{ $b->{level} } } @w ];
}

# mark_ignored($warnings, [codes]) -> the warnings, the ignored kinds marked and after the others
sub mark_ignored {
	my ($w, $ign) = @_;
	my %i = map { $_ => 1 } @{ ref $ign eq 'ARRAY' ? $ign : [] };
	$_->{ignored} = $i{ $_->{code} } ? 1 : 0 for @$w;
	return [ (grep { !$_->{ignored} } @$w), (grep { $_->{ignored} } @$w) ];
}

sub _slurp {
	my ($file) = @_;
	open my $fh, '<:raw', $file or return undef;
	local $/;
	my $t = <$fh>;
	close $fh;
	return $t;
}

# _rgDefault($master, $song, $mode) -> 'remote' or 'local' when Lyrion applies its default instead of ReplayGain data
# (Slim::Player::ReplayGain::fetchGainMode: "Default Adjustment for Remote Streams" for a stream without a gain of its
# own, "... for Local Tracks" for a track without track gain, in track mode or smart mode without album gain); else undef
sub _rgDefault {
	my ($client, $song, $mode) = @_;
	return undef unless $mode;
	my $t = $song->currentTrack or return undef;
	my $handler = eval { $song->currentTrackHandler };
	return undef if $handler && $handler->can('trackGain');    # a plugin gives the gain
	return undef unless $t->can('replay_gain');
	return undef if eval { Slim::Music::Info::isVolatileURL($t->url) };
	return defined $t->replay_gain ? undef : 'remote' if $t->remote;
	return defined $t->replay_gain ? undef : 'local' if $mode == 1;
	return undef if $mode == 2;
	my $album = eval { $t->album };
	return undef if !$album || !$album->can('replay_gain');
	my $albumGain = defined $album->replay_gain
		&& eval { Slim::Player::ReplayGain->trackAlbumMatch($client, -1) || Slim::Player::ReplayGain->trackAlbumMatch($client, 1) };
	return $albumGain || defined $t->replay_gain ? undef : 'local';
}

# ---- the ReplayGain SqueezeDSP's engine applied: as it starts a track for a player it writes the track's URL (Lyrion's
# $URL$, the song's streamUrl) and its gain into <prefs>/SqueezeDSP/Temp/previous_track_<id>.gob (foxLyrionDSP,
# SavePreviousTrack). The next track overwrites it, often while this one still plays (the stream runs ahead), so what
# is read is kept per player: at every stream Lyrion opens (Plugin.pm) and when the chain is asked
my %ENGINE;    # player id => [ [url, gain], ... ], the last few, the newest last

# Go's encoding/gob: an unsigned number in one byte (below 128), or the negated count of bytes and those bytes
sub _guint {
	my ($b, $p) = @_;
	return undef if $$p >= length $$b;
	my $c = ord substr $$b, $$p++, 1;
	return $c if $c < 128;
	my $n = 256 - $c;
	return undef if $n > 8 || $$p + $n > length $$b;
	my $v = unpack 'Q>', ("\0" x (8 - $n)) . substr($$b, $$p, $n);
	$$p += $n;
	return $v;
}

sub _gint { my $u = _guint(@_); return undef unless defined $u; return $u & 1 ? -($u >> 1) - 1 : $u >> 1 }

# prevTrack($bytes) -> (url, gain) from the engine's file (gob of { TrackURL string; TrackGain float64 }): messages of
# a length, a type id and the content; the type's own (a negative id) is passed over; in the value each field is the
# step to its number (from -1) and its value; a field with its zero value is left out (0 dB, or no URL)
sub prevTrack {
	my ($bytes) = @_;
	return () unless defined $bytes;
	my $pos = 0;
	while ($pos < length $bytes) {
		my $len = _guint(\$bytes, \$pos);
		return () if !defined $len || $pos + $len > length $bytes;
		my $end = $pos + $len;
		my $id = _gint(\$bytes, \$pos);
		return () unless defined $id;
		if ($id > 0) {
			my ($f, $url, $gain) = (-1, '', 0);
			while ($pos < $end) {
				my $d = _guint(\$bytes, \$pos);
				return () unless defined $d;
				last if !$d;
				$f += $d;
				if ($f == 0) {
					my $n = _guint(\$bytes, \$pos);
					return () if !defined $n || $pos + $n > $end;
					$url = substr $bytes, $pos, $n;
					$pos += $n;
				} elsif ($f == 1) {
					my $u = _guint(\$bytes, \$pos);
					return () unless defined $u;
					$gain = unpack 'd>', pack 'Q<', $u;    # the float's bytes in reverse order
				} else {
					return ();    # not this struct
				}
			}
			return length $url ? ($url, $gain) : ();
		}
		$pos = $end;
	}
	return ();
}

# engineSeen($id): reads the engine's file of this player and keeps what is in it
sub engineSeen {
	my ($id) = @_;
	(my $c = $id) =~ tr/:.-/___/;    # Lyrion's $CLIENTID$ (":" and "." to "-"), and the engine's file name ("-" and ":" to "_")
	my $file = File::Spec->catfile(Slim::Utils::Prefs::dir(), 'SqueezeDSP', 'Temp', "previous_track_$c.gob");
	return unless -s $file;
	my ($url, $gain) = prevTrack(_slurp($file));
	_engineKeep($id, $url, $gain) if defined $url;
	return;
}

# _engineKeep($id, $url, $gain): keeps what the engine applied to a track, the URL in small letters (the engine writes
# it so: "file:///music/the%20chet%20baker..." where Lyrion has "The%20Chet%20Baker")
sub _engineKeep {
	my ($id, $url, $gain) = @_;
	my $seen = $ENGINE{ lc $id } ||= [];
	@$seen = grep { $_->[0] ne lc $url } @$seen;
	push @$seen, [ lc $url, $gain ];
	shift @$seen while @$seen > 8;
	return;
}

# engineGain($id, @urls) -> the gain the engine applied to the track with one of these URLs, or undef (not seen)
sub engineGain {
	my ($id, @urls) = @_;
	for my $e (reverse @{ $ENGINE{ lc $id } || [] }) {
		return $e->[1] if grep { defined $_ && lc $_ eq $e->[0] } @urls;
	}
	return undef;
}

# dspGain($dsp, $cur, $prev, $next, $albumMatch) -> (dB, from): the ReplayGain SqueezeDSP's engine applies (foxLyrionDSP,
# LyrionDSPProcessAudio: ResolveReplayGain), from the data of its own squeezedsp.trackgain for the playing track and its
# neighbours in the playlist (the engine keeps the previous track's album gain itself: near enough the same); from is
# track, album, fixed (no data: its fixed gain) or spotify (its own gain for Spotify)
sub dspGain {
	my ($d, $cur, $prev, $next, $match) = @_;
	return ($d->{rg_spotify} // -4, 'spotify') if ($cur->{url} // '') =~ m{^spotify://};
	my ($tg, $ag, $fixed) = ($cur->{track_gain}, $cur->{album_gain}, [ $d->{rg_fixed} // -6, 'fixed' ]);
	my $track = defined $tg ? [ $tg, 'track' ] : $fixed;
	my $mode = $d->{rg_mode} || 3;    # 0: smart, as the engine
	# the album by its id (a stream without album gain): the engine then gives the whole album its fixed gain
	my $idMatch = length($cur->{album_id} // '') && grep { ($_->{album_id} // '') eq $cur->{album_id} } $prev, $next;
	my $r = $mode == 1 ? $track
		: $mode == 2 ? (defined $ag && $match ? [ $ag, 'album' ] : $idMatch ? $fixed : $track)
		: defined $ag ? ((grep { defined $_->{album_gain} && $_->{album_gain} == $ag } $prev, $next) ? [ $ag, 'album' ] : $track)
		: $idMatch ? $fixed : $track;
	return @$r;
}

# _dspGainOf($client, $song, $dsp) -> (dB, from): what the engine applied (its file), named by what dspGain makes of
# SqueezeDSP's data for the track ("album" when it is the album gain, ...); () when the engine's file has not shown it
sub _dspGainOf {
	my ($client, $song, $d) = @_;
	my $t = $song->currentTrack or return ();
	engineSeen($client->id);
	my $exact = engineGain($client->id, eval { $song->streamUrl }, $t->url);
	return () unless defined $exact;
	return ($exact) unless defined &Plugins::SqueezeDSP::Utils::_getTrackGainDataFromTrack;
	my $data = sub { my $t = shift or return {}; return eval { Plugins::SqueezeDSP::Utils::_getTrackGainDataFromTrack($client, $t, $t->url) } || {} };
	my $idx = eval { $song->index };
	my $near = sub {
		my $i = shift;
		return undef unless defined $i && $i >= 0;
		my $u = eval { Slim::Player::Playlist::track($client, $i) } or return undef;
		return ref $u ? $u : eval { Slim::Schema->objectForUrl({ url => $u, create => 1, readTags => 1 }) };
	};
	my $match = eval { Slim::Player::ReplayGain->trackAlbumMatch($client, -1) || Slim::Player::ReplayGain->trackAlbumMatch($client, 1) } ? 1 : 0;
	my $cur = $data->($t);
	my ($calc, $from) = dspGain($d, $cur, $data->($near->(defined $idx ? $idx - 1 : undef)), $data->($near->(defined $idx ? $idx + 1 : undef)), $match);
	return ($exact, gainFrom($exact, $calc, $from, $cur, $d));
}

# gainFrom($exact, $calc, $from, $data, $dsp) -> what the applied gain is: as worked out when it is that, else the value
# it is equal to (album gain, track gain, the fixed gain, Spotify's), else undef
sub gainFrom {
	my ($exact, $calc, $from, $cur, $d) = @_;
	my $eq = sub { defined $_[0] && abs($_[0] - $exact) < 0.005 };
	return $from if $eq->($calc);
	return 'album' if $eq->($cur->{album_gain});
	return 'track' if $eq->($cur->{track_gain});
	return 'fixed' if $eq->($d->{rg_fixed} // -6);
	return 'spotify' if $eq->($d->{rg_spotify} // -4);
	return undef;
}

# gather($client, amp => $status, dr => $dr, ignore => [codes], measured => { bps, secs }) -> the chain of the player (with its warnings; the
# ignored kinds marked "ignored" and put last)
sub gather {
	my ($client, %o) = @_;
	require Slim::Utils::Prefs;
	my $sp = Slim::Utils::Prefs::preferences('server')->client($client);
	my $id = $client->id;
	# a sync group gets one stream, made by its master: Lyrion's rule, SqueezeDSP and ReplayGain are the master's
	# (StreamingController and Song: getConvertCommand2 and fetchGainMode with the master); the volume stays the player's own
	my $synced = eval { $client->isSynced } ? 1 : 0;
	my $master = ($synced && eval { $client->master }) || $client;
	my $mid = $master->id;
	my %c = (player => {
		name => $client->name, id => $id, model => $client->model,
		model_name => (eval { $client->modelName } // undef),
		max_rate => (eval { $client->maxSupportedSamplerate } // undef),
		formats => [ eval { $client->formats } ],
		volume => (eval { $client->volume } // undef),
		dvc => $sp->get('digitalVolumeControl'),
		synced => $synced,
	});
	$c{sync} = { master => $master->name, is_master => $mid eq $id ? 1 : 0, others => join(', ', map { $_->name } eval { $client->syncedWith }) } if $synced;
	$c{lms} = { rg_mode => Slim::Utils::Prefs::preferences('server')->client($master)->get('replayGainMode') // 0 };
	if (my $song = $client->playingSong) {
		my $t = $song->currentTrack;
		if ($t) {
			$c{file} = { format => $t->content_type, rate => $t->samplerate, bits => $t->samplesize, bitrate => $t->bitrate,
				channels => $t->channels, remote => $t->remote ? 1 : 0, (defined $o{dr} ? (dr => $o{dr}) : ()) };
			my $out = eval { $song->streamformat } // $t->content_type;
			$c{stream} = { format => $out, rate => (eval { $song->samplerate } // undef), bits => (eval { $song->samplesize } // undef),
				bitrate => (eval { $song->streambitrate } // undef),
				transcoded => ($song->can('transcoded') ? ($song->transcoded ? 1 : 0) : undef) };
			$c{lms}{rg_applied} = $song->replayGain;
			$c{lms}{rg_default} = _rgDefault($master, $song, $c{lms}{rg_mode});
			my $ct = \%Slim::Player::TranscodingHelper::commandTable;
			my ($in, $lid) = ($t->content_type // '', lc $mid);
			my $cmd = $ct->{"$in-$out-*-$lid"} // $ct->{"$in-$out-*-$mid"} // $ct->{"$in-$out-*-*"};
			$c{route} = !defined $cmd ? ($in eq $out ? 'native' : 'unknown') : $cmd eq '-' ? 'native'
				: $cmd =~ /\[SqueezeDSP\]/ ? 'squeezedsp' : $cmd =~ /^\s*\[(\w+)\]/ ? $1 : 'other';
			# Lyrion takes the source's bit depth for a converted stream; SqueezeDSP's rule says what it sends
			# (lossless only: an MP3 or AAC it encodes again has no bit depth)
			if ($c{route} eq 'squeezedsp' && $out =~ /^(?:flc|pcm|wav|aif|alc)$/ && $cmd =~ /--bitsout=(\d+)/) {
				$c{stream}{bits_dsp} = $1 + 0;
			}
			$c{stream}{bitrate_guess} = 1 if $c{stream}{transcoded};    # Lyrion's estimate for a converted stream
			if (my $m = $o{measured}) {    # measured from the bytes the player received: no estimate
				@{ $c{stream} }{qw(bitrate_measured measured_secs)} = ($m->{bps}, $m->{secs});
			}
			# the same estimate as Lyrion's (Song::guessBitrateFromFormat: FLAC "assume 50% compression", PCM the plain
			# rate), with the bits SqueezeDSP really sends instead of the source's
			if (my $b = $c{stream}{bits_dsp}) {
				my $r = $c{stream}{rate} || $t->samplerate || 44100;
				$c{stream}{bitrate} = $out eq 'flc' ? $r * $b : $out =~ /wav|aif|pcm/ ? $r * $b * 2 : $c{stream}{bitrate};
			}
		}
	}
	# SqueezeDSP: <prefs>/SqueezeDSP/Settings/<mac with _>.settings.json
	my $dspFile = File::Spec->catfile(Slim::Utils::Prefs::dir(), 'SqueezeDSP', 'Settings', join('_', split /:/, $mid) . '.settings.json');
	if (-s $dspFile) {
		my $d = dsp(_slurp($dspFile));
		if ($d) {
			# SqueezeDSP's rules for this player (none: it is not used for it, or the plugin is off)
			my ($ct, $lid) = (\%Slim::Player::TranscodingHelper::commandTable, lc $mid);
			$d->{rules} = (grep { /-\Q$lid\E\z/i && ($ct->{$_} // '') =~ /\[SqueezeDSP\]/ } keys %$ct) ? 1 : 0;
			$c{dsp} = $d;
			# what its ReplayGain applies to the playing track (the master's: it makes the stream)
			my $song = $d->{on} && $d->{rg} ? $master->playingSong : undef;
			@$d{qw(rg_applied rg_from)} = _dspGainOf($master, $song, $d) if $song;
		}
	}
	# the bridges: the device with this player's MAC in upnpbridge.xml or raopbridge.xml (in the prefs folder)
	my ($prefsDir) = eval { require Slim::Utils::OSDetect; Slim::Utils::OSDetect::dirsFor('prefs') };
	$prefsDir //= Slim::Utils::Prefs::dir();
	for my $br ([ upnp => 'plugin.upnpbridge', 'upnpbridge.xml' ], [ airplay => 'plugin.raopbridge', 'raopbridge.xml' ]) {
		my $name = eval { Slim::Utils::Prefs::preferences($br->[1])->get('configfile') } || $br->[2];
		my $file = File::Spec->file_name_is_absolute($name) ? $name : File::Spec->catfile($prefsDir, $name);
		next unless -s $file;
		my $dev = bridge(_slurp($file), $id) or next;
		$c{bridge} = { type => $br->[0], %$dev };
		last;
	}
	$c{amp} = $o{amp} if $o{amp};
	$c{warnings} = mark_ignored(assess(\%c), $o{ignore});
	return \%c;
}

1;
