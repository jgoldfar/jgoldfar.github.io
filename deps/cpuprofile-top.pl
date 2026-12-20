#!/usr/bin/env perl
# Summarise V8 .cpuprofile files (from `node --cpu-prof`; `make bench-profile`)
# as the functions with the most self time, so a profile can be read in a
# terminal or pasted into a review. Only core Perl (JSON::PP), as on macOS
# and the Debian CI image.
#
# Usage: perl deps/cpuprofile-top.pl FILE.cpuprofile... [--top N]
use strict;
use warnings;
use JSON::PP;
use File::Basename qw(basename);

my $top = 25;
my @files;
while (@ARGV) {
  my $a = shift @ARGV;
  if ($a eq '--top') { $top = shift @ARGV; }
  else { push @files, $a; }
}
die "usage: $0 FILE.cpuprofile... [--top N]\n" unless @files;

for my $file (@files) {
  open my $fh, '<', $file or die "$file: $!\n";
  my $profile = decode_json(do { local $/; <$fh> });
  close $fh;

  # Each sample is a node id; its time is the delta that follows it.
  my %node = map { $_->{id} => $_ } @{ $profile->{nodes} };
  my ($samples, $deltas) = ($profile->{samples}, $profile->{timeDeltas});
  my (%self, $total);
  for my $i (0 .. $#$samples) {
    my $us = $deltas->[ $i + 1 ] // 0;
    my $cf = $node{ $samples->[$i] }{callFrame};
    my $where = $cf->{url} ? sprintf(' %s:%d', basename($cf->{url}), $cf->{lineNumber} + 1) : '';
    my $name = ($cf->{functionName} || '(anonymous)') . $where;
    $self{$name} += $us;
    $total += $us;
  }
  next unless $total;

  printf "%s: %.1f ms sampled\n%9s %6s  %s\n", basename($file), $total / 1000, 'self ms', '%', 'function';
  my @names = sort { $self{$b} <=> $self{$a} } keys %self;
  splice @names, $top if @names > $top;
  printf "%9.1f %5.1f%%  %s\n", $self{$_} / 1000, 100 * $self{$_} / $total, $_ for @names;
}
