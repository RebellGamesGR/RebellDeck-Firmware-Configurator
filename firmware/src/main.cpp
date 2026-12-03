#include <Arduino.h>

#include "rebeldeck_contract.h"
#include "rebeldeck_master.h"
#include "rebeldeck_slave.h"

#if defined(REBELDECK_ROLE_MASTER) && defined(REBELDECK_ROLE_SLAVE)
#error "Only one RebellDeck role may be defined at a time."
#endif

#if !defined(REBELDECK_ROLE_MASTER) && !defined(REBELDECK_ROLE_SLAVE)
#error "A RebellDeck role must be defined."
#endif

namespace {

#if defined(REBELDECK_ROLE_MASTER)
RebelDeck::MasterApp g_app;
#else
RebelDeck::SlaveApp g_app;
#endif

} // namespace

void setup()
{
	g_app.setup();
}

void loop()
{
	g_app.loop();
}

