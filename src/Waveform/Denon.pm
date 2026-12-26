package Plugins::Waveform::Denon;

# The status of a Denon receiver over its control protocol (TCP port 23, ASCII commands ending in CR, as in the
# "AVR-3312CI/AVR-3312 PROTOCOL" documents): power, input, master volume, mute, listening mode, Audyssey MultEQ,
# Dynamic EQ and Dynamic Volume. Read-only: only queries ("XX?") are sent, never a command.
# Run as a helper process (main), never inside LMS: connecting and waiting would block the server. The port takes
# one client at a time, so the connection is closed as soon as the answers are in. The receiver needs
# "Network Standby" on to answer while it is in standby. Plain Perl, no Slim dependencies.

use strict;
use warnings;

use IO::Select ();
use IO::Socket::INET ();
use JSON::PP ();
use Time::HiRes ();

use constant QUERIES => ('PW?', 'SI?', 'MV?', 'MU?', 'MS?', 'PSMULTEQ: ?', 'PSDYNEQ ?', 'PSDYNVOL ?');
use constant WAIT    => 0.35;    # seconds to read the answers to one query (the receiver answers within 200 ms)
use constant CONNECT => 2;

# query($host[, port => 23, wait => s, queries => [...]]) -> { ok, power, input, volume_db, mute, mode, multeq,
# dyneq, dynvol, lines } or { error }
sub query {
	my ($host, %o) = @_;
	# a receiver busy with another client may accept and close at once: writing then fails, it must not kill us
	local $SIG{PIPE} = 'IGNORE';
	my $s = IO::Socket::INET->new(PeerAddr => $host, PeerPort => $o{port} // 23, Proto => 'tcp', Timeout => CONNECT)
		or return { error => "no connection to $host: " . ($@ || $!) };
	binmode $s;
	my $sel = IO::Select->new($s);
	my $buf = '';
	for my $q (@{ $o{queries} || [QUERIES] }) {
		defined syswrite($s, "$q\r") or last;
		my $end = Time::HiRes::time() + ($o{wait} // WAIT);
		while ((my $left = $end - Time::HiRes::time()) > 0) {
			last unless $sel->can_read($left);
			my $n = sysread($s, my $chunk, 4096);
			last unless $n;
			$buf .= $chunk;
		}
	}
	close $s;
	my @lines = grep { length } split /\r\n?|\n/, $buf;
	return { error => "no answer from $host" } unless @lines;
	return { ok => 1, %{ parse(@lines) }, lines => \@lines };
}

# parse(@lines) -> the status from the answers (the last answer of a kind counts: the receiver also sends events)
sub parse {
	my %r;
	for (@_) {
		if    (/^PW(ON|STANDBY)\s*$/)      { $r{power} = $1 }
		elsif (/^SI(.+?)\s*$/)             { $r{input} = $1 }
		elsif (/^MVMAX/)                   { }
		elsif (/^MV(\d{2,3})\s*$/)         { $r{volume_db} = volume_db($1); $r{volume_min} = $1 eq '99' ? 1 : 0 }
		elsif (/^MU(ON|OFF)\s*$/)          { $r{mute} = $1 eq 'ON' ? 1 : 0 }
		elsif (/^MS(.+?)\s*$/)             { $r{mode} = $1 }
		elsif (/^PSMULTEQ:\s*(.+?)\s*$/)   { $r{multeq} = $1 }
		elsif (/^PSDYNEQ\s+(.+?)\s*$/)     { $r{dyneq} = $1 }
		elsif (/^PSDYNVOL\s+(.+?)\s*$/)    { $r{dynvol} = $1 }
	}
	return \%r;
}

# volume_db("45") -> -35; "455" -> -34.5 (a third digit 5 is half a dB); 80 is 0 dB; "99" is the minimum (undef);
# "995" is -80.5
sub volume_db {
	my ($v) = @_;
	return undef if $v eq '99';
	my $n = substr($v, 0, 2) + (length $v == 3 ? 0.5 : 0);
	return $n >= 99 ? $n - 180 : $n - 80;
}

# Helper process: arguments <host> <output.json>; writes the status (or the error) atomically.
sub main {
	my ($host, $out) = @ARGV;
	die "usage: Denon::main -- <host> <output.json>\n" unless defined $host && defined $out;
	my $r = query($host);
	open my $fh, '>:raw', "$out.tmp" or die "$out.tmp: $!\n";
	print {$fh} JSON::PP->new->canonical->encode($r) or die "$out.tmp: $!\n";
	close $fh or die "$out.tmp: $!\n";
	rename "$out.tmp", $out or die "rename $out: $!\n";
	exit 0;
}

1;
