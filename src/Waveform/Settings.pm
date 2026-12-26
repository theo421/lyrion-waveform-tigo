package Plugins::Waveform::Settings;

# Settings: background library scan (on/off), number of tracks at the same time, display in Material, status,
# delete all waveforms, failed tracks.

use strict;
use warnings;
use utf8;
use base qw(Slim::Web::Settings);

use Slim::Utils::Prefs;

my $prefs = preferences('plugin.waveform');

sub name { return Slim::Web::HTTP::CSRF->protectName('PLUGIN_WAVEFORM') }

sub page { return Slim::Web::HTTP::CSRF->protectURI('plugins/Waveform/settings/basic.html') }

use constant FAIL_LIST => 100;    # failed tracks shown on the settings page

# display in Material: the allowed values, the first is the default
my %CHOICES = (
	display => [qw(wave bottom contour stereo strip bar)],
	color   => [qw(theme loudness heat dynamics)],
	layers  => [qw(rms peakrms)],
	scale   => [qw(lin db)],
	height  => [qw(normal compact)],
	barheight => [qw(level crest)],
	dynscale  => [qw(fixed track album)],
	dynsmooth => [qw(3 0 1 6)],
);

# file:///a/b%20c.flac#10-20 -> /a/b c.flac (part 10-20 s)
sub _path {
	my ($u) = @_;
	my $part = $u =~ s/#([\d.]+)-([\d.]*)\z// ? sprintf(' (%s-%s s)', $1, $2) : '';
	(my $p = $u) =~ s{^file://}{};
	$p =~ s/%([0-9A-Fa-f]{2})/chr hex $1/ge;
	utf8::decode($p);
	return $p . $part;
}

# error text from sox or a decoder: UTF-8 bytes (file names), shown as text
sub _text {
	my ($t) = @_;
	return $t unless defined $t && !utf8::is_utf8($t);
	my $c = $t;
	return utf8::decode($c) ? $c : $t;
}

sub prefs { return ($prefs, 'scan', 'jobs', 'display', 'color', 'layers', 'scale', 'height', 'hoverdb', 'livedb', 'silence', 'loudest', 'queuedr', 'barheight', 'dynscale', 'dynlow', 'dynhigh', 'dynsmooth', 'usestereo', 'browsedr', 'lrlabels', 'chain', 'amp_ip_1', 'amp_player_1', 'amp_ip_2', 'amp_player_2', 'amp_ip_3', 'amp_player_3', 'amp_ip_4', 'amp_player_4', 'amp_ip_5', 'amp_player_5') }

sub handler {
	my ($class, $client, $params, @rest) = @_;

	if ($params->{saveSettings}) {
		$params->{pref_scan} = $params->{pref_scan} ? 1 : 0;
		my $j = $params->{pref_jobs} // 0;
		$params->{pref_jobs} = $j =~ /^\d+\z/ && $j <= 16 ? $j + 0 : 0;
		for my $k (keys %CHOICES) {
			my $v = $params->{"pref_$k"} // '';
			$params->{"pref_$k"} = (grep { $_ eq $v } @{ $CHOICES{$k} }) ? $v : $CHOICES{$k}[0];
		}
		$params->{"pref_$_"} = $params->{"pref_$_"} ? 1 : 0 for qw(hoverdb livedb silence loudest queuedr usestereo browsedr lrlabels chain);
		# the receivers: a host name or IP address (or none), and one of the players (or none)
		my %ids = map { lc($_->id) => 1 } Slim::Player::Client::clients();
		for my $n (1 .. 5) {
			my $ip = $params->{"pref_amp_ip_$n"} // '';
			$ip =~ s/^\s+|\s+\z//g;
			$params->{"pref_amp_ip_$n"} = $ip =~ /\A[A-Za-z0-9][A-Za-z0-9.\-]{0,252}\z/ ? $ip : '';
			my $pl = lc($params->{"pref_amp_player_$n"} // '');
			$params->{"pref_amp_player_$n"} = $ids{$pl} ? $pl : ($pl =~ /\A(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\z/ ? $pl : '');
		}
		# the fixed limits of the dynamics: whole dB from 0 to 30, red below green
		my ($lo, $hi) = map { my $v = $params->{"pref_$_"} // ''; $v =~ /\A\s*(\d{1,2})\s*\z/ && $1 <= 30 ? $1 + 0 : undef } qw(dynlow dynhigh);
		($lo, $hi) = (6, 18) unless defined $lo && defined $hi && $lo < $hi;
		@{$params}{qw(pref_dynlow pref_dynhigh)} = ($lo, $hi);
		Plugins::Waveform::Plugin::set_scan($params->{pref_scan});
		Plugins::Waveform::Plugin::clear_all() if $params->{clearAll};
		Plugins::Waveform::Plugin::retry_failed() if $params->{retryFailed} && !$params->{clearAll};
	}

	# after saving (SUPER::handler writes the prefs) the new number of jobs applies
	my $body = $class->SUPER::handler($client, $params, @rest);
	Plugins::Waveform::Plugin::set_jobs() if $params->{saveSettings};
	return $body;
}

sub beforeRender {
	my ($class, $params) = @_;
	my $st = Plugins::Waveform::Plugin::status();
	$st->{running_paths} = [ map { _path($_) } grep { m{^file://} } @{ $st->{running_all} || [] } ];
	if ($st->{failed}) {
		$st->{failures} = [ map { +{ path => _path($_->{url}), error => _text($_->{error}) } }
			@{ Plugins::Waveform::Plugin::failures(FAIL_LIST) } ];
	}
	$st->{percent} = $st->{total} ? sprintf('%.1f', 100 * ($st->{done} + $st->{failed}) / $st->{total}) : 0;
	$st->{dr_percent} = $st->{total} ? sprintf('%.1f', 100 * ($st->{dr_done} + $st->{failed}) / $st->{total}) : 0;
	my $cores = $st->{cores} || 1;
	$params->{jobOptions} = [ map { { value => $_, cores => $_ } } 1 .. ($cores > 16 ? 16 : $cores) ];
	$params->{autoJobs} = $cores > 1 ? int($cores / 2) : 1;
	$params->{waveStatus} = $st;
	# the players for the receiver's setting (a player that is not connected now stays in the list when it is chosen)
	my @players = sort { lc $a->{name} cmp lc $b->{name} } map { { id => lc $_->id, name => $_->name } } Slim::Player::Client::clients();
	for my $n (1 .. 5) {
		my $chosen = lc($prefs->get("amp_player_$n") // '');
		push @players, { id => $chosen, name => $chosen } if length $chosen && !grep { $_->{id} eq $chosen } @players;
	}
	$params->{ampPlayers} = \@players;

	return;
}

1;
