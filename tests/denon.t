use strict;
use warnings;
use Test::More;
use IO::Socket::INET ();
use POSIX ();

use_ok('Plugins::Waveform::Denon');
my $D = 'Plugins::Waveform::Denon';

# the volume: 80 is 0 dB, a third digit 5 is half a dB
is $D->can('volume_db')->('80'), 0, 'MV80 = 0 dB';
is $D->can('volume_db')->('45'), -35, 'MV45 = -35 dB';
is $D->can('volume_db')->('455'), -34.5, 'MV455 = -34.5 dB';
is $D->can('volume_db')->('805'), 0.5, 'MV805 = +0.5 dB';
is $D->can('volume_db')->('00'), -80, 'MV00 = -80 dB';
is $D->can('volume_db')->('995'), -80.5, 'MV995 = -80.5 dB';
is $D->can('volume_db')->('99'), undef, 'MV99 = the minimum';

my $p = $D->can('parse')->('PWON', 'SICD', 'MV455', 'MVMAX 98', 'MUOFF', 'MSPURE DIRECT', 'PSMULTEQ:AUDYSSEY', 'PSDYNEQ OFF', 'PSDYNVOL NGT');
is_deeply $p, { power => 'ON', input => 'CD', volume_db => -34.5, volume_min => 0, mute => 0, mode => 'PURE DIRECT',
	multeq => 'AUDYSSEY', dyneq => 'OFF', dynvol => 'NGT' }, 'parse: the answers';
is $D->can('parse')->('MSSTEREO', 'MSDIRECT')->{mode}, 'DIRECT', 'parse: the last answer counts (events)';

# a fake receiver on a local port: answers the queries as a Denon does
my $srv = IO::Socket::INET->new(LocalAddr => '127.0.0.1', LocalPort => 0, Listen => 1, Proto => 'tcp', ReuseAddr => 1) or die "listen: $!";
my $port = $srv->sockport;
my %answer = ('PW?' => "PWON\r", 'SI?' => "SIDVD\r", 'MV?' => "MV35\rMVMAX 98\r", 'MU?' => "MUOFF\r", 'MS?' => "MSSTEREO\r",
	'PSMULTEQ: ?' => "PSMULTEQ:OFF\r", 'PSDYNEQ ?' => "PSDYNEQ ON\r", 'PSDYNVOL ?' => "PSDYNVOL OFF\r");
my $pid = fork();
die "fork: $!" unless defined $pid;
if (!$pid) {
	my $c = $srv->accept or POSIX::_exit(1);
	my $buf = '';
	while (sysread($c, my $chunk, 1024)) {
		$buf .= $chunk;
		while ($buf =~ s/^([^\r]*)\r//) {
			syswrite($c, $answer{$1} // '');
		}
	}
	POSIX::_exit(0);
}
close $srv;
my $r = $D->can('query')->('127.0.0.1', port => $port, wait => 0.15);
waitpid $pid, 0;
ok $r->{ok}, 'query: connected';
is_deeply [ @$r{qw(power input volume_db mute mode multeq dyneq dynvol)} ], [ 'ON', 'DVD', -45, 0, 'STEREO', 'OFF', 'ON', 'OFF' ],
	'query: every answer read';

# a receiver that accepts and closes at once (busy with another client): an error, no SIGPIPE
my $busy = IO::Socket::INET->new(LocalAddr => '127.0.0.1', LocalPort => 0, Listen => 1, Proto => 'tcp', ReuseAddr => 1) or die;
my $bport = $busy->sockport;
my $bpid = fork();
if (!$bpid) { my $c = $busy->accept; close $c; POSIX::_exit(0) }
close $busy;
my $b = $D->can('query')->('127.0.0.1', port => $bport, wait => 0.1);
waitpid $bpid, 0;
like $b->{error} // '', qr/no answer/, 'query: accepted and closed at once, an error (not killed by SIGPIPE)';

# nothing listening (port 1 on this host)
like $D->can('query')->('127.0.0.1', port => 1, wait => 0.1)->{error} // '', qr/no connection|no answer/, 'query: no receiver, an error';

done_testing;
