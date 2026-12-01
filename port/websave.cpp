// Web port: merge the family save from the server (remote.dat) into the
// local one, so two devices never wipe each other's players or times.
#include "all.h"

static int sameentry( palyaegyfeleidok* a, int i, palyaegyfeleidok* b, int j ) {
	return a->idok[i] == b->idok[j] &&
		strcmp( a->nevek1[i], b->nevek1[j] ) == 0 &&
		strcmp( a->nevek2[i], b->nevek2[j] ) == 0;
}

// Best-time list: union of both, without duplicates, fastest first, top MAXIDOK.
static void mergetimes( palyaegyfeleidok* dst, palyaegyfeleidok* src ) {
	if( dst->idokszama < 0 || dst->idokszama > MAXIDOK ) dst->idokszama = 0;
	if( src->idokszama < 0 || src->idokszama > MAXIDOK ) return;
	palyaegyfeleidok out;
	memset( &out, 0, sizeof( out ) );
	int ia = 0, ib = 0;
	while( out.idokszama < MAXIDOK && (ia < dst->idokszama || ib < src->idokszama) ) {
		// Skip src entries already present in dst:
		if( ib < src->idokszama ) {
			int dup = 0;
			for( int k = 0; k < dst->idokszama; k++ )
				if( sameentry( dst, k, src, ib ) ) { dup = 1; break; }
			if( dup ) { ib++; continue; }
		}
		int takea;
		if( ia >= dst->idokszama ) takea = 0;
		else if( ib >= src->idokszama ) takea = 1;
		else takea = dst->idok[ia] <= src->idok[ib];
		palyaegyfeleidok* p = takea ? dst : src;
		int i = takea ? ia++ : ib++;
		int n = out.idokszama++;
		out.idok[n] = p->idok[i];
		strcpy( out.nevek1[n], p->nevek1[i] );
		strcpy( out.nevek2[n], p->nevek2[i] );
	}
	*dst = out;
}

// Returns 1 if something was merged (caller saves).
int webmergeremote( void ) {
	// Kept outside the saved folder (/elma) so it never races the storage sync.
	static char nev[] = "/tmp/remote.dat";
	if( access( nev, 0 ) != 0 )
		return 0;
	state_s* r = new state_s( nev );
	remove( nev );

	for( int i = 0; i < MAXPALYASZAM; i++ ) {
		mergetimes( &State->palyakidejei[i].singleidok, &r->palyakidejei[i].singleidok );
		mergetimes( &State->palyakidejei[i].multiidok, &r->palyakidejei[i].multiidok );
	}

	// Players: union by name; keep the record with more levels completed.
	for( int j = 0; j < r->jatekosokszama && j < MAXJATEKOS; j++ ) {
		jatekos* pr = &r->jatekosok[j];
		if( !pr->nev[0] ) continue;
		int found = -1;
		for( int i = 0; i < State->jatekosokszama; i++ )
			if( strcmp( State->jatekosok[i].nev, pr->nev ) == 0 ) { found = i; break; }
		if( found < 0 ) {
			if( State->jatekosokszama < MAXJATEKOS )
				State->jatekosok[State->jatekosokszama++] = *pr;
		}
		else if( pr->sikerespalyakszama > State->jatekosok[found].sikerespalyakszama ) {
			State->jatekosok[found] = *pr;
		}
	}
	delete r;
	return 1;
}
